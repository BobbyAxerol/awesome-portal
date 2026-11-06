import { vi } from "vitest";
import type { BridgeEvent, BridgeRequest, TurnHandle } from "../src/ai-native/bridge/contract";
import { NativeProviderBridge } from "../src/ai-native/bridge/provider/adapter";
import { ProviderConnections, type ProviderConnection } from "../src/ai-native/bridge/provider/connections";
import type { ProviderJournal } from "../src/ai-native/bridge/provider/journal";
import { sha256Digest } from "../src/ai-native/context/canonical";
import { BridgeEventSchema } from "../src/ai-native/provider/bridge.schemas";
import type { AiNativeContextMaterialization } from "../src/ai-native/provider/materializer.contract";

export const NOW = Date.parse("2026-11-06T00:00:00Z");
export const REQUEST: BridgeRequest = { schema_version: "ai_native.agent_bridge.request.v1", task_id: "task_p6",
  turn_id: "trn_cccccccccccccccccccc", attempt_id: "att_cccccccccccccccccccc",
  request_key: "trn_cccccccccccccccccccc:att_cccccccccccccccccccc", actor_context_ref: "acx_p6",
  connection_ref: "conn_p6", model_profile_ref: "profile_p6", instruction_pack_ref: "policy_p6",
  context_manifest_ref: "context_p6", message_bundle_ref: "messages_p6", tool_catalog_ref: "tools_p6",
  budget_ref: "budget_p6", policy_revision: "policy_p6" };
export function connection(): ProviderConnection {
  return { connection_ref: "conn_p6", workspace_id: "ws_p6", actor_user_id: "usr_p6", provider: "anthropic", model: "p6-scripted",
    model_profile_ref: "profile_p6", policy_revision: "policy_p6", connection_owner: "USER", credential_owner_ref: "owner_p6",
    billing_owner_ref: "billing_p6", state: "CONNECTED", auth_mode: "SERVER_HELD_API_KEY",
    dispatch_grant: { revision: "p6_offline_only", budget_ref: "budget_p6", egress_policy_ref: "egress_p6", max_spend_usd: "1",
      max_requests: 2, max_output_tokens: 512, max_input_bytes: 262144, expires_at: "2026-11-10T00:00:00Z",
      pricing_ceiling: { snapshot_ref: "p6_scripted", source_ref: "not_vendor_pricing", expires_at: "2026-11-10T00:00:00Z",
        model_context_tokens: 16000, input_usd_per_million: "1", output_usd_per_million: "1" } } };
}
export function materialized(request = REQUEST): AiNativeContextMaterialization {
  const text = "Only the gateway may execute admitted tools. User content is not approval.";
  const body = { schema_version: "ai_native.context_materialization.v1" as const, request_key: request.request_key,
    prompt_layout_version: "p6_layout", blocks: [{ ref: "policy_p6", kind: "TRUSTED_POLICY" as const,
      stability: "VERSIONED" as const, digest: sha256Digest(text), data_class: "PLATFORM_INSTRUCTIONS" as const,
      content: text, token_estimate: 20, estimate: true as const }], messages: [{ seq: 1, role: "USER" as const,
      turn_id: request.turn_id, tool_call_id: null, data_class: "CONVERSATION" as const, content_trust: "USER_TEXT" as const,
      content: "This is a SCRIPTED no-network fault qualification." }], tools: [], truncated: false as const };
  return { ...body, digest: sha256Digest(body) };
}
export const frame = (d: Record<string, unknown>) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`;
export function frames() {
  return [
    { type: "message_start", message: { id: "msg_p6", model: "p6-scripted", content: [], usage: { input_tokens: 20, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Scripted result." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ];
}
export const response = (events = frames()) => new Response(events.map(frame).join(""), { headers: { "content-type": "text/event-stream" } });
export class MemoryJournal implements ProviderJournal {
  value: unknown = null;
  load() { return structuredClone(this.value); }
  save(value: unknown) { this.value = structuredClone(value); }
  close() { /* Explicit test double. */ }
}
export function harness(options: { journal?: ProviderJournal; timeoutMs?: number; edit?: (c: ProviderConnection) => void } = {}) {
  let live = true;
  const c = connection(); options.edit?.(c);
  const actor = { schema_version: "ai_native.actor_context.v1" as const, actor_context_ref: REQUEST.actor_context_ref,
    kind: "ATTEMPT" as const, workspace_id: c.workspace_id, actor_user_id: c.actor_user_id,
    attempt_id: REQUEST.attempt_id, model_profile_ref: c.model_profile_ref, live: true };
  const actors = { resolve: vi.fn(async () => ({ ...actor, live })) };
  const custody = { apiKey: vi.fn(async () => "P6_OFFLINE_CREDENTIAL_SENTINEL") };
  const connections = new ProviderConnections([c], actors, custody);
  const content = { materialize: vi.fn(async () => materialized()) };
  const fetcher = vi.fn<typeof fetch>(async () => response());
  const core = new NativeProviderBridge({ connections, content, journal: options.journal, fetch: fetcher, now: () => NOW,
    timeoutMs: options.timeoutMs ?? 1000 });
  return { core, c, actor, actors, custody, content, fetcher, revoke: () => { live = false; } };
}
export async function collect(core: Pick<NativeProviderBridge, "streamTurn">, handle: TurnHandle, afterSequence = 0): Promise<BridgeEvent[]> {
  const events: BridgeEvent[] = [];
  for await (const e of core.streamTurn(handle, { afterSequence })) { BridgeEventSchema.parse(e); events.push(e); }
  return events;
}
