/**
 * AI Native Loop — payload types, from the generated contract only.
 *
 * Every shape the module reads or writes is an alias into
 * `@portal/contracts-ai-native-session` (openapi `ai-native-session`). No DTO
 * is hand-written here: a field the contract does not publish does not exist
 * in the browser.
 */

import type { components } from "@portal/contracts-ai-native-session";

type S = components["schemas"];

export type Session = S["Session"];
export type SessionListPage = S["SessionListPage"];
export type SessionCreateRequest = S["SessionCreateRequest"];
export type SessionCreateResult = S["SessionCreateResult"];
export type SessionSnapshot = S["SessionSnapshot"];
export type SessionMode = S["SessionMode"];
export type SessionCounts = S["SessionCounts"];
export type SnapshotAxes = S["SnapshotAxes"];
export type TaskState = S["TaskState"];
export type ContextManifest = S["ContextManifest"];
export type ContextComponent = S["ContextComponent"];
export type ContextComponentKey = S["ContextComponentKey"];

/** The ten ContextManifest components, in the order 01_IA §16.4 names them. */
export const CONTEXT_COMPONENT_KEYS: readonly ContextComponentKey[] = [
  "actor",
  "intent",
  "source",
  "data",
  "runtime",
  "parameter",
  "evaluation",
  "evidence",
  "ui",
  "instruction",
] as const;
export type ContextRef = S["ContextRef"];
export type ContextPatchRequest = S["ContextPatchRequest"];
export type ContextPatchResult = S["ContextPatchResult"];
export type ActionId = S["ActionId"];
export type ActionAffordance = S["ActionAffordance"];
/** Closed affordance reason (DX-31); `AI_NATIVE_REASON_NONE` exactly when enabled. */
export type ActionReasonCode = S["ActionReasonCode"];
export type PendingAttention = S["PendingAttention"];
export type UsageSummaryLine = S["UsageSummaryLine"];
export type MessageSendRequest = S["MessageSendRequest"];
/** `turn` is the USER turn; `attempt.turn_id` is the AGENT turn (DX-35). */
export type TurnReceipt = S["TurnReceipt"];
export type TurnRetryRequest = S["TurnRetryRequest"];
export type TurnAcceptedPayload = S["TurnAcceptedPayload"];
export type Turn = S["Turn"];
export type Task = S["Task"];
export type TaskControl = S["TaskControl"];
export type TaskControlRequest = S["TaskControlRequest"];
export type TaskControlResult = S["TaskControlResult"];
export type Interaction = S["Interaction"];
export type InteractionAnswer = S["InteractionAnswer"];
export type InteractionQuestion = S["InteractionQuestion"];
export type InteractionReplyRequest = S["InteractionReplyRequest"];
export type InteractionReplyResult = S["InteractionReplyResult"];
export type UsageSummary = S["UsageSummary"];
export type ActivityPage = S["ActivityPage"];
export type AiNativeEvent = S["AiNativeEvent"];
export type EventType = S["EventType"];
export type StreamTerminalFrame = S["StreamTerminalFrame"];
export type StreamHeartbeat = S["StreamHeartbeat"];
export type AiNativeErrorBody = S["AiNativeError"];
export type AiNativeErrorCode = S["AiNativeErrorCode"];
export type RuntimeLabel = S["RuntimeLabel"];
export type TurnFailedPayload = S["TurnFailedPayload"];
export type ToolCallCompletedPayload = S["ToolCallCompletedPayload"];

/** Where the evidence of a whole session comes from: a QuantBT run read (REAL) or a labelled fixture (DX-63). */
export type EvidenceSourceKind = S["EvidenceSourceKind"];
/** One evidence read the agent's `research.read_evidence` tool returned, as the gateway persisted it in `tool.call.completed` (DX-64). */
export type AiNativeEvidenceCard = S["AiNativeEvidenceCard"];
