/**
 * S11-C2 · one orchestrator (addendum A: §5.4, PROVIDER_BRIDGE_CONTRACT_V1
 * §3 option 2, CI-01): who issues the next step of a model exchange, written
 * down once in code and checked where a bridge is admitted.
 *
 * AI Native owns the research workflow (task, approval, tools, receipts); the
 * provider bridge owns one model turn and its native continuation. The bridge
 * never drives a business tool: every step boundary ends with
 * `turn.completed AWAITING_TOOL_RESULTS | AWAITING_INTERACTION`, and the
 * gateway alone issues the next step (`submitToolResults`,
 * `submitInteractionResult`, `resumeTurn`, `cancelModelTurn`) after it has
 * persisted what that step depends on. A bridge that declares its own SDK
 * loop (`SDK_LOOP_WITH_GATEWAY_CALLBACK`) would be a second orchestrator
 * calling tools on its own clock, so its capability document is refused as
 * contract-incompatible before any turn starts (typed, nothing sent).
 *
 * What this never does: let a provider retry re-run a side-effect tool (a
 * tool call id answered once is answered from its TOOL_RESULT receipt, in this
 * attempt or in a retry of the same turn, DX-30); let a submit run before its
 * receipt commits; or let Stop claim anything about a QuantBT run (the model
 * turn only, `NONE_MODEL_TURN_ONLY`).
 */

import type { BridgeExchangeLoopMode } from "../bridge/contract";

/** The ordered persistence rule each dependent step waits for (the gateway's commit order). */
export const AI_NATIVE_RECEIPTS_BEFORE_DEPENDENT_WORK = Object.freeze([
  "BINDING_BEFORE_START_OR_RESUME",
  "EVENT_PERSISTED_BEFORE_ACTION",
  "TOOL_REQUEST_CHECKPOINT_BEFORE_EXECUTION",
  "TOOL_RESULT_CHECKPOINT_BEFORE_SUBMISSION",
  "INTERACTION_ROW_BEFORE_CARD",
  "ANSWER_COMMITTED_BEFORE_CONTINUATION",
] as const);

export const AI_NATIVE_ORCHESTRATION = Object.freeze({
  schema_version: "ai_native.orchestration.v1",
  exchange_loop_mode: "STEPWISE_CONTINUATION" as BridgeExchangeLoopMode,
  /** The one component that issues the next model step. */
  next_step_issuer: "AI_NATIVE_GATEWAY",
  /** The one component that runs a business tool (the provider never does). */
  tool_executor: "AI_NATIVE_GATEWAY",
  model_turn_owner: "PROVIDER_BRIDGE",
  research_workflow_owner: "AI_NATIVE",
  receipts_before_dependent_work: AI_NATIVE_RECEIPTS_BEFORE_DEPENDENT_WORK,
  /** A tool call id answered once is answered from its receipt on every later delivery. */
  provider_retry_reruns_side_effects: false,
  stop_effect: "NONE_MODEL_TURN_ONLY",
});

/** The exchange loop mode the consumer accepts; anything else is a second orchestrator. */
export function exchangeLoopIncompatibility(mode: BridgeExchangeLoopMode | string): string | null {
  return mode === AI_NATIVE_ORCHESTRATION.exchange_loop_mode
    ? null
    : `EXCHANGE_LOOP_MODE ${String(mode).slice(0, 64)} (consumer ${AI_NATIVE_ORCHESTRATION.exchange_loop_mode}: the gateway issues every next step)`;
}
