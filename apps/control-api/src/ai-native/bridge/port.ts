/**
 * The bridge port as the module consumes it: the `AgentBridgePort` interface
 * of `contract.ts` (PROVIDER_BRIDGE_CONTRACT_V1 §4), its DI token, the typed
 * transport signals the gateway understands, and the default bridge used when
 * no provider is connected.
 *
 * Nothing here talks to a provider. Real adapters are Bobby-owned
 * (`bridge/provider/**`, DX-19); until one is wired every turn fails typed
 * with `PROVIDER_UNAVAILABLE` and no automatic fallback.
 */

import { Injectable } from "@nestjs/common";

import type {
  AgentBridgePort,
  BridgeErrorV1,
  BridgeEvent,
  CancelOutcome,
  Capabilities,
  CapabilitiesQuery,
  ResumeTurnRequest,
  SubmitAck,
  TurnHandle,
  TurnStatus,
} from "./contract";

export type { AgentBridgePort } from "./contract";
export { AI_NATIVE_BRIDGE } from "../ai-native.tokens";

/** The event stream of a step was lost mid-way; the consumer resumes from its last persisted sequence. */
export class BridgeStreamLostError extends Error {
  constructor(message = "bridge stream lost") {
    super(message);
    this.name = "BridgeStreamLostError";
  }
}

/** No provider connection is configured for this deployment. */
export class BridgeUnavailableError extends Error {
  constructor(message = "no AI provider bridge is configured") {
    super(message);
    this.name = "BridgeUnavailableError";
  }
}

export function isBridgeError(value: unknown): value is BridgeErrorV1 {
  return typeof value === "object" && value !== null
    && (value as { schema_version?: unknown }).schema_version === "ai_native.agent_bridge.error.v1";
}

/** Default bridge: refuses every call so the gateway records a typed provider failure. */
@Injectable()
export class UnavailableBridge implements AgentBridgePort {
  async getCapabilities(_query: CapabilitiesQuery): Promise<Capabilities> {
    throw new BridgeUnavailableError();
  }

  async startTurn(): Promise<TurnHandle> {
    throw new BridgeUnavailableError();
  }

  // eslint-disable-next-line require-yield
  async *streamTurn(): AsyncIterable<BridgeEvent> {
    throw new BridgeUnavailableError();
  }

  async submitToolResults(): Promise<SubmitAck> {
    throw new BridgeUnavailableError();
  }

  async submitInteractionResult(): Promise<SubmitAck> {
    throw new BridgeUnavailableError();
  }

  async cancelModelTurn(_handle: TurnHandle): Promise<CancelOutcome> {
    return { requested_by: "USER", provider_stop: "UNSUPPORTED", quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: null };
  }

  async getTurnStatus(): Promise<TurnStatus> {
    return { state: "UNKNOWN", last_sequence: 0, resumable: false, capability_revision: "none" };
  }

  async resumeTurn(_req: ResumeTurnRequest): Promise<TurnHandle> {
    throw new BridgeUnavailableError();
  }
}
