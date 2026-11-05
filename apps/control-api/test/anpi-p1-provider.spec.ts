import { describe, expect, it, vi } from "vitest";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { NativeProviderBridge } from "../src/ai-native/bridge/provider/adapter";
import { AI_NATIVE_PROVIDER_ADAPTERS, configuredConnections, createSmokeBridge } from "../src/ai-native/bridge/provider/adapter.module";
import { ProviderConnections, type ProviderConnection, type ProviderFamily } from "../src/ai-native/bridge/provider/connections";
import { ENDPOINTS, usageQuantities } from "../src/ai-native/bridge/provider/wire";
import { readSse } from "../src/ai-native/bridge/provider/sse";
import { maximumRequestSpend, usdUnits } from "../src/ai-native/bridge/provider/budget";
import type { AgentBridgePort, BridgeEvent, BridgeRequest } from "../src/ai-native/bridge/contract";
import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { AI_NATIVE_BRIDGE } from "../src/ai-native/ai-native.tokens";
import { CONTROL_API_CONFIG } from "../src/tokens";
import { AI_NATIVE_ACTOR_CONTEXT, AI_NATIVE_CONNECTION_RESOLVER, AI_NATIVE_CONTEXT_MATERIALIZER, AI_NATIVE_PROVIDER_ADAPTER } from "../src/ai-native/provider/provider.tokens";
import type { AiNativeConnectionResolver } from "../src/ai-native/provider/capability.service";
import { sha256Digest } from "../src/ai-native/context/canonical";
import { ValidatingBridge } from "../src/ai-native/provider/validating-bridge";
import { BridgeCapabilitiesSchema, BridgeEventSchema } from "../src/ai-native/provider/bridge.schemas";
import type { AiNativeActorContext } from "../src/ai-native/provider/provider.contract";
import type { AiNativeContextMaterialization, AiNativeMaterializeRefusalCode } from "../src/ai-native/provider/materializer.contract";
import { AiNativeMaterializeRefusalError } from "../src/ai-native/provider/materialize/render";

const NOW = Date.parse("2026-11-05T00:00:00Z");
const TURN = "trn_aaaaaaaaaaaaaaaaaaaa", ATTEMPT = "att_aaaaaaaaaaaaaaaaaaaa", NEXT_ATTEMPT = "att_bbbbbbbbbbbbbbbbbbbb";
const request = (overrides: Partial<BridgeRequest> = {}): BridgeRequest => ({
  schema_version: "ai_native.agent_bridge.request.v1", task_id: "task_1", turn_id: TURN, attempt_id: ATTEMPT,
  request_key: `${TURN}:${ATTEMPT}`, actor_context_ref: "acx_test", connection_ref: "conn_1", model_profile_ref: "profile_1",
  instruction_pack_ref: "instructions_1", context_manifest_ref: "context_1", message_bundle_ref: "messages_1",
  tool_catalog_ref: "tools_1", budget_ref: "budget_1", policy_revision: "policy_1", ...overrides,
});
const connection = (provider: ProviderFamily = "openai"): ProviderConnection => ({
  connection_ref: "conn_1", workspace_id: "workspace_1", actor_user_id: "actor_1", provider,
  model: "explicit-test-model", model_profile_ref: "profile_1", policy_revision: "policy_1", state: "CONNECTED",
  connection_owner: "USER", credential_owner_ref: "owner_1", billing_owner_ref: "billing_1",
  auth_mode: "SERVER_HELD_API_KEY", dispatch_grant: { revision: "grant_1", budget_ref: "budget_1", egress_policy_ref: "egress_1",
    pricing_ceiling: { snapshot_ref: "price_fixture", source_ref: "offline_test_only", expires_at: "2026-11-05T01:00:00Z",
      model_context_tokens: 16000, input_usd_per_million: "0.10", output_usd_per_million: "0.20" },
    max_spend_usd: "0.01", max_requests: 1, max_input_bytes: 16000, max_output_tokens: 32, expires_at: "2026-11-05T01:00:00Z" },
});
function materialized(): AiNativeContextMaterialization {
  const content = "Only answer the current task.";
  const body = { schema_version: "ai_native.context_materialization.v1" as const, request_key: `${TURN}:${ATTEMPT}`,
    prompt_layout_version: "layout_1", blocks: [{ ref: "policy_1", kind: "TRUSTED_POLICY" as const, stability: "VERSIONED" as const,
      digest: sha256Digest(content), data_class: "CONVERSATION" as const, content, token_estimate: 8, estimate: true as const }],
    messages: [{ seq: 1, role: "USER" as const, turn_id: TURN, tool_call_id: null, data_class: "CONVERSATION" as const,
      content_trust: "USER_TEXT" as const, content: "Say hello." }], tools: [], truncated: false as const };
  return { ...body, digest: sha256Digest(body) };
}
const sse = (data: unknown, event?: string) => `${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
function transcript(provider: ProviderFamily, reason = "stop"): string {
  if (provider === "openai") return [
    { type: "response.created", response: { id: "resp_test" } },
    { type: "response.output_text.delta", delta: "Hello ✓", output_index: 0 },
    { type: "response.completed", response: { id: "resp_test", status: "completed", usage: {
      input_tokens: 10, input_tokens_details: { cached_tokens: 4 }, output_tokens: 3, output_tokens_details: { reasoning_tokens: 0 } } } },
  ].map(d => sse(d, d.type)).join("");
  if (provider === "anthropic") return [
    { type: "message_start", message: { id: "msg_test", usage: { input_tokens: 7, cache_read_input_tokens: 2, cache_creation_input_tokens: 1, output_tokens: 0 } } },
    { type: "ping" },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello ✓" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: reason === "length" ? "max_tokens" : "end_turn" }, usage: { output_tokens: 3 } },
    { type: "message_stop" },
  ].map(d => sse(d, d.type)).join("");
  return sse({ id: "chat_test", choices: [{ delta: { content: "Hello ✓", reasoning_content: "PRIVATE" }, finish_reason: null }] })
    + sse({ id: "chat_test", choices: [{ delta: {}, finish_reason: reason }], usage: {
      prompt_tokens: 10, prompt_cache_hit_tokens: 4, prompt_cache_miss_tokens: 6, completion_tokens: 3 } }) + sse("[DONE]");
}
function response(text: string, fragment = 7): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += fragment) controller.enqueue(bytes.slice(i, i + fragment));
    controller.close();
  } }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}
function harness(provider: ProviderFamily = "openai", modify?: (c: ProviderConnection) => void) {
  let actor: AiNativeActorContext | null = { schema_version: "ai_native.actor_context.v1", actor_context_ref: "acx_test", kind: "ATTEMPT",
    workspace_id: "workspace_1", actor_user_id: "actor_1", attempt_id: ATTEMPT, model_profile_ref: "profile_1", live: true };
  const c = connection(provider); modify?.(c);
  const custody = { apiKey: vi.fn(async () => "unit-test-credential") };
  const connections = new ProviderConnections([c], { resolve: async () => actor }, custody);
  const content = { materialize: vi.fn(async () => materialized()) };
  const fetcher = vi.fn<typeof fetch>(async () => response(transcript(provider)));
  const options = { connections, content, fetch: fetcher, now: () => NOW, timeoutMs: 1000 };
  const core = new NativeProviderBridge(options);
  const port = new ValidatingBridge(core, { timeoutMs: 2000, origin: "ADAPTER" });
  return { c, content, custody, connections, fetcher, options, core, port, setActor: (a: typeof actor) => { actor = a; },
    revoke: () => { actor = { ...actor!, live: false }; } };
}
async function collect(port: NativeProviderBridge | ValidatingBridge, r = request()) {
  const h = await port.startTurn(r); const events: BridgeEvent[] = [];
  for await (const event of port.streamTurn(h)) { BridgeEventSchema.parse(event); events.push(event); }
  return { h, events };
}
const errorOf = (events: BridgeEvent[]) => {
  const event = events.at(-1); expect(event?.type).toBe("turn.failed");
  if (event?.type !== "turn.failed") throw new Error("Expected typed failure");
  return event.payload.error;
};

describe("ANPI-P1 official text transports (offline provider-shaped transcripts)", () => {
  it.each(["openai", "anthropic", "deepseek"] as const)("%s sends only the selected key, streams and reports exact usage", async provider => {
    const h = harness(provider);
    const caps = await h.port.getCapabilities({ connectionRef: "conn_1", actorContextRef: "acx_test" });
    BridgeCapabilitiesSchema.parse(caps);
    expect(caps.contract.contract_version).toBe("1.1.0");
    expect(caps.model_profiles[0].features).toMatchObject({ tool_calling: false, resume: "UNSUPPORTED" });
    const { events } = await collect(h.port);
    expect(events.filter(e => e.type !== "usage.updated").map(e => e.type)).toEqual(["turn.started", "text.delta", "turn.completed"]);
    expect(events.map(e => e.sequence)).toEqual(events.map((_, i) => i + 1));
    expect(JSON.stringify(events)).not.toMatch(/unit-test-credential|PRIVATE|resp_test|msg_test|chat_test/);
    expect(events.find(e => e.type === "text.delta")).toMatchObject({ payload: { text: "Hello ✓" } });
    const receipt = events.filter(e => e.type === "usage.updated").at(-1)!;
    if (receipt.type !== "usage.updated") throw new Error("usage");
    expect(receipt.payload.receipt.quantities).toMatchObject({ input_total_tokens: 10, output_tokens: 3,
      ordinary_input_tokens: provider === "anthropic" ? 7 : 6, cache_read_input_tokens: provider === "anthropic" ? 2 : 4,
      cache_write_input_tokens: provider === "anthropic" ? 1 : null });
    expect(receipt.payload.receipt.cost.state).toBe("UNKNOWN");
    const [url, init] = h.fetcher.mock.calls[0];
    expect(url).toBe(ENDPOINTS[provider]); expect(init?.redirect).toBe("error");
    const headers = new Headers(init?.headers);
    expect(headers.get(provider === "anthropic" ? "x-api-key" : "authorization"))
      .toBe(provider === "anthropic" ? "unit-test-credential" : "Bearer unit-test-credential");
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("explicit-test-model"); expect(body.tools).toBeUndefined();
    expect((body.input ?? body.messages).every((m: { content: string }) => m.content.length > 0)).toBe(true);
    expect(body.max_output_tokens ?? body.max_tokens).toBe(32);
    expect(h.custody.apiKey).toHaveBeenCalledTimes(1);
  });
  it.each([202, 401, 403, 429, 500])("HTTP %s is never terminal success and raw errors stay private", async status => {
    const h = harness(); h.fetcher.mockResolvedValue(new Response("unit-test-credential", { status }));
    const { events } = await collect(h.port);
    expect(events).toHaveLength(1); expect(errorOf(events).auto_fallback).toBe(false);
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(events)).not.toContain("unit-test-credential");
  });
  it("EOF after text is an unknown dispatched outcome, never completion or retry", async () => {
    const h = harness(); const text = transcript("openai").split("event: response.completed")[0];
    h.fetcher.mockResolvedValue(response(text));
    const { h: handle, events } = await collect(h.port);
    expect(errorOf(events)).toMatchObject({ side_effect_state: "UNKNOWN", consumer_action: "RECONCILE_RECEIPTS_FIRST", retryable: false });
    await h.port.startTurn(request());
    await expect(async () => { for await (const _ of h.core.streamTurn(handle)) { /* consume */ } }).rejects.toThrow();
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["anthropic", "deepseek"] as const)("%s token-limit finish stays MAX_OUTPUT_TOKENS", async provider => {
    const h = harness(provider); h.fetcher.mockResolvedValue(response(transcript(provider, "length")));
    expect((await collect(h.port)).events.at(-1)).toMatchObject({ payload: { terminal_reason: "MAX_OUTPUT_TOKENS" } });
  });
  it("OpenAI incomplete is only accepted for its explicit max-output reason", async () => {
    const h = harness(); h.fetcher.mockResolvedValue(response(sse({ type: "response.created", response: { id: "r" } })
      + sse({ type: "response.incomplete", response: { id: "r", status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } })));
    expect((await collect(h.port)).events.at(-1)).toMatchObject({ payload: { terminal_reason: "MAX_OUTPUT_TOKENS" } });
  });
  it("malformed native finish reason is never coerced into terminal success", async () => {
    const h = harness("deepseek");
    h.fetcher.mockResolvedValue(response(sse({ id: "chat_test", choices: [{ delta: { content: "Hello" }, finish_reason: null }] })
      + sse({ id: "chat_test", choices: [{ delta: {}, finish_reason: ["stop"] }] }) + sse("[DONE]")));
    const { events } = await collect(h.port); errorOf(events);
    expect(events.some(e => e.type === "turn.completed")).toBe(false);
  });
});

describe("scope, consent and bounded dispatch", () => {
  it.each(["workspace", "actor", "attempt", "profile", "dead", "capability-only"])("denies %s before content/key/fetch", async mismatch => {
    const h = harness(); const a = await h.connections.actors.resolve("acx_test");
    if (!a) throw new Error("actor");
    if (mismatch === "workspace") a.workspace_id = "other";
    if (mismatch === "actor") a.actor_user_id = "other";
    if (mismatch === "attempt") a.attempt_id = "other";
    if (mismatch === "profile") a.model_profile_ref = "other";
    if (mismatch === "dead") a.live = false;
    if (mismatch === "capability-only") a.kind = "CAPABILITY_READ";
    h.setActor(a);
    expect(errorOf((await collect(h.port)).events).side_effect_state).toBe("NONE_DISPATCHED");
    expect(h.content.materialize).not.toHaveBeenCalled(); expect(h.custody.apiKey).not.toHaveBeenCalled(); expect(h.fetcher).not.toHaveBeenCalled();
  });
  it.each(["revoked", "disconnected", "account", "no-grant", "expired", "budget"])("denies %s without sending", async reason => {
    const h = harness("openai", c => {
      if (reason === "revoked") c.state = "REVOKED";
      if (reason === "disconnected") c.state = "DISCONNECTED";
      if (reason === "account") c.auth_mode = "OFFICIAL_ACCOUNT_CONNECTION";
      if (reason === "no-grant") delete c.dispatch_grant;
      if (reason === "expired") c.dispatch_grant!.expires_at = "2026-11-04T00:00:00Z";
      if (reason === "budget") c.dispatch_grant!.budget_ref = "other";
    });
    errorOf((await collect(h.port)).events); expect(h.fetcher).not.toHaveBeenCalled();
  });
  it.each(["ACTOR_CONTEXT_NOT_LIVE", "CONTEXT_DIGEST_MISMATCH", "EGRESS_CONSENT_REQUIRED", "EGRESS_POLICY_DENIED", "CONTEXT_TOO_LARGE"] as const)
    ("pull refusal %s emits one failure, no start or dispatch", async (code: AiNativeMaterializeRefusalCode) => {
      const h = harness(); h.content.materialize.mockRejectedValue(new AiNativeMaterializeRefusalError(code, "Safe refusal"));
      const { events } = await collect(h.port);
      expect(events).toHaveLength(1); expect(errorOf(events).side_effect_state).toBe("NONE_DISPATCHED");
      expect(h.custody.apiKey).not.toHaveBeenCalled(); expect(h.fetcher).not.toHaveBeenCalled();
    });
  it.each(["block", "whole", "request-key"])("refuses %s materialization mismatch", async mismatch => {
    const h = harness(); const m = materialized();
    if (mismatch === "block") m.blocks[0].content += "injected";
    if (mismatch === "whole") m.digest = sha256Digest("other");
    if (mismatch === "request-key") { m.request_key = "other:attempt"; const { digest: _, ...body } = m; m.digest = sha256Digest(body); }
    h.content.materialize.mockResolvedValue(m);
    errorOf((await collect(h.port)).events); expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("missing key and oversized payload do not call fetch", async () => {
    const h = harness(); h.custody.apiKey.mockResolvedValue(null as never);
    errorOf((await collect(h.port)).events); expect(h.fetcher).not.toHaveBeenCalled();
    const small = harness("openai", c => { c.dispatch_grant!.max_input_bytes = 1; });
    expect(errorOf((await collect(small.port)).events).code).toBe("CONTEXT_TOO_LARGE");
    expect(small.fetcher).not.toHaveBeenCalled();
  });
  it("duplicate start is idempotent; changed identity is refused", async () => {
    const h = harness(); const [a, b] = await Promise.all([h.core.startTurn(request()), h.core.startTurn(request())]);
    expect(a).toEqual(b);
    await expect(h.core.startTurn(request({ message_bundle_ref: "changed" }))).rejects.toThrow();
    expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("request reservation is retained after ambiguous dispatch failure", async () => {
    const h = harness(); h.fetcher.mockRejectedValue(new Error("private native error unit-test-credential"));
    errorOf((await collect(h.port)).events);
    const a = await h.connections.actors.resolve("acx_test"); a!.attempt_id = NEXT_ATTEMPT; h.setActor(a);
    const m = materialized(); m.request_key = `${TURN}:${NEXT_ATTEMPT}`;
    const { digest: _, ...body } = m; m.digest = sha256Digest(body); h.content.materialize.mockResolvedValue(m);
    const result = await collect(h.port, request({ attempt_id: NEXT_ATTEMPT, request_key: `${TURN}:${NEXT_ATTEMPT}` }));
    expect(errorOf(result.events).code).toBe("QUOTA_EXCEEDED"); expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["tiny", "missing-price", "expired-price"])("USD guard refuses %s before sending", async mode => {
    const h = harness("openai", c => {
      if (mode === "tiny") c.dispatch_grant!.max_spend_usd = "0.00000001";
      if (mode === "missing-price") delete c.dispatch_grant!.pricing_ceiling;
      if (mode === "expired-price") c.dispatch_grant!.pricing_ceiling!.expires_at = "2026-11-04T00:00:00Z";
    });
    expect(errorOf((await collect(h.port)).events).code).toBe("QUOTA_EXCEEDED"); expect(h.fetcher).not.toHaveBeenCalled();
    expect(usdUnits("0.00000001")).toBe(1n);
    expect(maximumRequestSpend(connection(), NOW)).toBe(160640n);
  });
  it("consent revoked while credential lookup yields is fenced by a fresh pull", async () => {
    const h = harness(); let consent = true;
    h.content.materialize.mockImplementation(async () => {
      if (!consent) throw new AiNativeMaterializeRefusalError("EGRESS_CONSENT_REQUIRED", "Consent revoked");
      return materialized();
    });
    h.custody.apiKey.mockImplementation(async () => { consent = false; return "unit-test-credential"; });
    expect(errorOf((await collect(h.port)).events)).toMatchObject({ code: "CAPABILITY_UNSUPPORTED", consumer_action: "WAIT_USER", side_effect_state: "NONE_DISPATCHED" });
    expect(h.content.materialize).toHaveBeenCalledTimes(2); expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("a second request cannot spend the same USD balance despite available request quota", async () => {
    const h = harness("openai", c => { c.dispatch_grant!.max_requests = 2; c.dispatch_grant!.max_spend_usd = "0.002"; });
    expect((await collect(h.port)).events.at(-1)?.type).toBe("turn.completed");
    const a = await h.connections.actors.resolve("acx_test"); a!.attempt_id = NEXT_ATTEMPT; h.setActor(a);
    const m = materialized(); m.request_key = `${TURN}:${NEXT_ATTEMPT}`;
    const { digest: _, ...body } = m; m.digest = sha256Digest(body); h.content.materialize.mockResolvedValue(m);
    expect(errorOf((await collect(h.port, request({ attempt_id: NEXT_ATTEMPT, request_key: m.request_key }))).events).code).toBe("QUOTA_EXCEEDED");
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("cancellation, revocation and unsupported continuation", () => {
  it("Stop interrupts a stream stalled in reader.read", async () => {
    const h = harness(); const cancelled = vi.fn();
    h.fetcher.mockResolvedValue(new Response(new ReadableStream({ cancel: cancelled }), { headers: { "content-type": "text/event-stream" } }));
    const handle = await h.core.startTurn(request());
    const pending = (async () => { const out = []; for await (const event of h.core.streamTurn(handle)) out.push(event); return out; })();
    await vi.waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(1));
    await h.core.cancelModelTurn(handle, "USER");
    expect((await pending).at(-1)).toMatchObject({ type: "turn.cancelled", payload: { provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" } });
    expect(cancelled).toHaveBeenCalled();
  });
  it("deadline also interrupts fetch that does not implement AbortSignal", async () => {
    const h = harness(); h.fetcher.mockImplementation(() => new Promise(() => undefined));
    const port = new NativeProviderBridge({ ...h.options, timeoutMs: 15 });
    expect(errorOf((await collect(port)).events).code).toBe("TIMEOUT");
  });
  it("revocation after context pull prevents egress", async () => {
    const h = harness(); h.content.materialize.mockImplementation(async () => { h.revoke(); return materialized(); });
    expect(errorOf((await collect(h.port)).events).code).toBe("AUTH_REVOKED"); expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("revocation during streaming stops data publication", async () => {
    const h = harness(); const handle = await h.core.startTurn(request()); const events = [];
    for await (const event of h.core.streamTurn(handle)) { events.push(event); if (event.type === "text.delta") h.revoke(); }
    expect(errorOf(events).code).toBe("AUTH_REVOKED"); expect(events.some(e => e.type === "turn.completed")).toBe(false);
  });
  it.each(["stop", "eof"])("Anthropic partial usage survives %s without invented finality", async mode => {
    const h = harness("anthropic"); const handle = await h.core.startTurn(request()); const events: BridgeEvent[] = [];
    if (mode === "eof") h.fetcher.mockResolvedValue(response(transcript("anthropic").split("event: message_delta")[0]));
    for await (const event of h.core.streamTurn(handle)) {
      events.push(event);
      if (mode === "stop" && event.type === "text.delta") await h.core.cancelModelTurn(handle, "USER");
    }
    const usages = events.filter(e => e.type === "usage.updated");
    expect(usages.length).toBeGreaterThan(0); expect(usages.at(-1)?.payload.receipt.marker).toBe("CUMULATIVE_SNAPSHOT");
    expect(events.some(e => e.type === "turn.completed")).toBe(false);
    if (mode === "stop") expect(events.at(-1)).toMatchObject({ type: "turn.cancelled", payload: { partial_usage_receipt_id: usages.at(-1)!.payload.receipt.receipt_id } });
    else errorOf(events);
  });
  it.each(["late-text", "fallback", "tools", "model-change"])("refuses native %s without domain dispatch", async mode => {
    const h = harness("anthropic");
    const start = sse({ type: "message_start", message: { id: "msg", model: mode === "model-change" ? "unapproved-model" : "explicit-test-model" } });
    const extra = mode === "late-text" ? sse({ type: "message_delta", delta: { stop_reason: "end_turn" } })
      + sse({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "late" } })
      : sse({ type: "content_block_start", index: 0, content_block: { type: mode === "fallback" ? "fallback" : "tool_use" } });
    h.fetcher.mockResolvedValue(response(start + extra + sse({ type: "message_stop" })));
    const { events } = await collect(h.port);
    errorOf(events); expect(events.some(e => e.type === "text.delta" || e.type === "tool.call.completed" || e.type === "turn.completed")).toBe(false);
  });
  it("all unsupported continuations refuse without sending; unknown status stays UNKNOWN", async () => {
    const h = harness(); const handle = await h.core.startTurn(request());
    expect(await h.core.submitToolResults(handle, [])).toMatchObject({ code: "CAPABILITY_UNSUPPORTED", auto_fallback: false });
    await expect(h.core.resumeTurn({ ...request(), resume: { after_sequence: 0, reason: "STREAM_LOST" } })).rejects.toThrow();
    expect(await h.core.getTurnStatus({ ...handle, requestKey: "absent" })).toMatchObject({ state: "UNKNOWN", resumable: false });
    expect(h.fetcher).not.toHaveBeenCalled();
  });
});

describe("usage, framing and flag-OFF registration", () => {
  it("unknown usage is null; reported zero is distinct; contradictory counts refuse", () => {
    expect(usageQuantities("openai", {}).input_total_tokens).toBeNull();
    expect(usageQuantities("deepseek", { prompt_tokens: 0, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 0 }).ordinary_input_tokens).toBe(0);
    expect(() => usageQuantities("openai", { input_tokens: 1, input_tokens_details: { cached_tokens: 2 } })).toThrow();
    expect(() => usageQuantities("anthropic", { input_tokens: -1 })).toThrow();
    expect(() => usageQuantities("deepseek", { prompt_tokens: 10, prompt_cache_hit_tokens: 8, prompt_cache_miss_tokens: 9 })).toThrow();
  });
  it("SSE supports split UTF-8, CRLF, multiline data and comments", async () => {
    const res = response(": heartbeat\r\nevent: text\r\ndata: hé✓\r\ndata: world\r\n\r\n", 1);
    const out = []; for await (const frame of readSse(res.body!)) out.push(frame);
    expect(out).toEqual([{ event: "text", data: "hé✓\nworld" }]);
  });
  it("SSE rejects truncated and oversized frames", async () => {
    for (const text of ["data: incomplete", `data: ${"x".repeat(262145)}\n\n`]) {
      await expect(async () => { for await (const _ of readSse(response(text, 65536).body!)) { /* consume */ } }).rejects.toThrow();
    }
  });
  it("flag OFF/test mode never reads native config or keys; native malformed config is safe", async () => {
    const h = harness(); const env = new Proxy({}, { get() { throw new Error("private environment read"); } });
    const flags = { FEATURE_AI_NATIVE: "false", FEATURE_AI_NATIVE_PROVIDER: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false", AI_NATIVE_PROVIDER_ADAPTER_MODE: "NATIVE" } as const;
    expect(configuredConnections(flags, h.connections.actors, env)).toBeNull();
    expect(configuredConnections({ ...flags, FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER" }, h.connections.actors, env)).toBeNull();
    expect(() => configuredConnections({ ...flags, FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true" }, h.connections.actors, { ANPI_PROVIDER_CONNECTIONS_JSON: "private-invalid" }))
      .toThrow("values have been withheld");
    await expect(createSmokeBridge().startTurn(request())).rejects.toThrow();
  });
  it("default and ambiguous connections never select a global credential", async () => {
    const h = harness(); expect(await h.connections.scoped("default", "acx_test")).toBeNull();
    const other = { ...connection(), connection_ref: "conn_2", model_profile_ref: "profile_2" };
    const registry = new ProviderConnections([connection(), other], h.connections.actors, h.custody);
    expect(registry.connectionRefFor({ workspaceId: "workspace_1", actorUserId: "actor_1" })).toBeNull();
    expect(h.custody.apiKey).not.toHaveBeenCalled();
  });
  it.each([false, true])("Nest resolves the real materializer/capability/bridge cycle with native=%s", async enabled => {
    const h = harness(); const CAPABILITIES = Symbol("TEST_CAPABILITIES");
    const flags = { FEATURE_AI_NATIVE: enabled ? "true" : "false", FEATURE_AI_NATIVE_PROVIDER: enabled ? "true" : "false",
      FEATURE_AI_NATIVE_PROVIDER_ADAPTER: enabled ? "true" : "false", AI_NATIVE_PROVIDER_ADAPTER_MODE: "NATIVE" };
    const registryEntry = connection(); registryEntry.dispatch_grant!.expires_at = "2999-01-01T00:00:00Z";
    registryEntry.dispatch_grant!.pricing_ceiling!.expires_at = "2999-01-01T00:00:00Z";
    vi.stubEnv("ANPI_PROVIDER_CONNECTIONS_JSON", JSON.stringify([registryEntry]));
    vi.stubEnv("OPENAI_API_KEY", "unit-test-credential");
    vi.stubGlobal("fetch", h.fetcher);
    class TestModule {}
    Module({ providers: [
      { provide: CONTROL_API_CONFIG, useValue: flags }, { provide: AI_NATIVE_ACTOR_CONTEXT, useValue: h.connections.actors },
      ...AI_NATIVE_PROVIDER_ADAPTERS,
      { provide: AI_NATIVE_BRIDGE, useFactory: (adapter: AgentBridgePort | null) => adapter ?? new UnavailableBridge(), inject: [AI_NATIVE_PROVIDER_ADAPTER] },
      { provide: CAPABILITIES, useFactory: (bridge: AgentBridgePort) => ({ bridge }), inject: [AI_NATIVE_BRIDGE] },
      { provide: AI_NATIVE_CONTEXT_MATERIALIZER, useFactory: (_caps: unknown) => h.content, inject: [CAPABILITIES] },
    ] })(TestModule);
    try {
      const app = await NestFactory.createApplicationContext(TestModule, { logger: false, abortOnError: false });
      try {
        const bridge = app.get<AgentBridgePort>(AI_NATIVE_BRIDGE);
        // The real capability reader chains .catch(), including when native is OFF.
        const resolver = app.get<AiNativeConnectionResolver>(AI_NATIVE_CONNECTION_RESOLVER);
        await expect(resolver.connectionRefFor({ workspaceId: "workspace_1", actorUserId: "actor_1" })
          .catch(() => "unexpected-rejection")).resolves.toBe(enabled ? "conn_1" : null);
        await expect(resolver.connectionRefFor({ workspaceId: "another_workspace", actorUserId: "actor_1" })
          .catch(() => "unexpected-rejection")).resolves.toBeNull();
        if (enabled) {
          expect(bridge).toBeInstanceOf(NativeProviderBridge);
          expect((await collect(bridge as NativeProviderBridge)).events.at(-1)?.type).toBe("turn.completed");
          expect(h.content.materialize).toHaveBeenCalledTimes(2);
        }
        else expect(bridge).toBeInstanceOf(UnavailableBridge);
      } finally { await app.close(); }
    } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
  });
});
