/**
 * S11-K3 · a bridge module for the smoke runner's bridge lane in tests
 * (CA-22): it exports `createSmokeBridge()`, the way Bobby's module may.
 * Behind it sits the provider test adapter with one fixed plain answer, so
 * the runner and the live checks can be exercised end to end without a
 * vendor; the checks themselves never see a script. A turn on the handle
 * `smoke_revoked_handle` behaves as a revoked connection would at the
 * provider: the capability document still lists the connection, the turn
 * fails AUTH_REVOKED / RECONNECT_CONNECTION.
 *
 * Test material only: never registered in the module, never a provider PASS.
 */

import type { AgentBridgePort, Capabilities, CapabilitiesQuery } from "../src/ai-native/bridge/contract";
import { ProviderTestAdapter, scriptUsage, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";

export const SMOKE_REVOKED_HANDLE = "smoke_revoked_handle";

class SmokeBridge extends ProviderTestAdapter {
  constructor() {
    super((context) => (context.request.connection_ref === SMOKE_REVOKED_HANDLE
      ? [{ event: "turn.started", payload: {} }, { event: "turn.failed", payload: { error: { schema_version: "ai_native.agent_bridge.error.v1", code: "AUTH_REVOKED", retryable: false,
        consumer_action: "RECONNECT_CONNECTION", side_effect_state: "NONE_DISPATCHED", auto_fallback: false, retry_after_seconds: null, message_safe: "the connection was revoked" } } }]
      : [{ event: "turn.started", payload: {} }, { event: "text.delta", payload: { block_index: 0, text: "Hello." } },
        { event: "usage.updated", payload: scriptUsage(context, 0, 1, "FINAL", { ordinary: 80, read: 0, write: 0, output: 3 }) },
        { event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] } }]) as ScriptItem[]);
  }

  override async getCapabilities(query: CapabilitiesQuery): Promise<Capabilities> {
    const doc = await super.getCapabilities(query);
    // A revoked handle still answers a document; the bridge says its connection is CONNECTED so the turn reaches AUTH_REVOKED.
    return query.connectionRef === SMOKE_REVOKED_HANDLE
      ? { ...doc, connections: doc.connections.map((connection) => ({ ...connection, connection_ref: SMOKE_REVOKED_HANDLE })) }
      : doc;
  }
}

export function createSmokeBridge(): AgentBridgePort {
  return new SmokeBridge();
}
