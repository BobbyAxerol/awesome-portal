/**
 * S11-C2 · content pull / push for a real adapter (BR-95 consumer prep,
 * proposed CI-13), without touching the bridge protocol files.
 *
 * Pull: an adapter that received `request.v1` (refs only) calls
 * `AI_NATIVE_CONTEXT_MATERIALIZER.materialize({ actor_context_ref, turn_id,
 * attempt_id, request_key })` before it builds any provider payload, and
 * again at a continuation or resume (`pullContent` below wraps that call). The
 * answer is the plan's blocks (stable-first), the messages (the current user
 * message and this attempt's tool exchange, tool output UNTRUSTED_TOOL_OUTPUT)
 * and the exact tool subset with JSON Schemas. A typed refusal means nothing
 * may be sent: the adapter ends the turn with the bridge error
 * `materializeRefusalToBridgeError` names and never falls back to refs or a
 * cached text.
 *
 * Push: the gateway pushes tool results (`submitToolResults`, after the
 * TOOL_RESULT receipt commits) and interaction results
 * (`submitInteractionResult`, after the answer commits); the adapter never
 * runs a business tool and never pulls a result by itself.
 *
 * What this never does: add an operation to `AgentBridgePort`, carry a
 * credential, or turn a refusal into partial content.
 */

import type { BridgeErrorV1 } from "../bridge/contract";
import type { AiNativeContextMaterialization, AiNativeContextMaterializer, AiNativeMaterializeRefusalCode, AiNativeMaterializeRequest } from "./materializer.contract";
import { AiNativeMaterializeRefusalError } from "./materialize/render";

/** The port an in-process adapter pulls content through (bound to `AI_NATIVE_CONTEXT_MATERIALIZER`). */
export type AiNativeContentPullPort = AiNativeContextMaterializer;

export type ContentPullOutcome =
  | { ok: true; content: AiNativeContextMaterialization }
  | { ok: false; refusal: { code: AiNativeMaterializeRefusalCode; message_safe: string }; error: BridgeErrorV1 };

/**
 * Consumer proposal (CI-13 b): the bridge error an adapter ends the turn with
 * when the pull is refused. Nothing was dispatched in every case.
 */
export function materializeRefusalToBridgeError(code: AiNativeMaterializeRefusalCode, messageSafe: string): BridgeErrorV1 {
  const base = { schema_version: "ai_native.agent_bridge.error.v1" as const, side_effect_state: "NONE_DISPATCHED" as const, auto_fallback: false as const, retry_after_seconds: null };
  const message = messageSafe.slice(0, 500);
  switch (code) {
    case "CONTEXT_TOO_LARGE":
      return { ...base, code: "CONTEXT_TOO_LARGE", retryable: true, consumer_action: "SHRINK_CONTEXT", message_safe: message };
    case "ACTOR_CONTEXT_NOT_LIVE":
      return { ...base, code: "CANCELLED", retryable: false, consumer_action: "NONE", message_safe: message };
    case "EGRESS_CONSENT_REQUIRED":
      return { ...base, code: "CAPABILITY_UNSUPPORTED", retryable: false, consumer_action: "WAIT_USER", message_safe: message };
    default:
      return { ...base, code: "CAPABILITY_UNSUPPORTED", retryable: false, consumer_action: "NONE", message_safe: message };
  }
}

/** One pull through the port; a typed refusal comes back as data with the bridge error to end the turn with. */
export async function pullContent(port: AiNativeContentPullPort, request: AiNativeMaterializeRequest, signal?: AbortSignal): Promise<ContentPullOutcome> {
  try {
    return { ok: true, content: await port.materialize(request, signal) };
  } catch (error) {
    if (error instanceof AiNativeMaterializeRefusalError) {
      return { ok: false, refusal: error.refusal, error: materializeRefusalToBridgeError(error.code, error.messageSafe) };
    }
    throw error;
  }
}
