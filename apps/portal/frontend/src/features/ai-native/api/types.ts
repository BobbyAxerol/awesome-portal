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

/* ------------------------------------------------------------ S2 · ANX-02 */

/** One research read the agent made (S2 wave 1, DX-70): the only envelope of a research reader, persisted as the card of `tool.call.completed`. */
export type AiNativeReadReceipt = S["AiNativeReadReceipt"];
/** What a `tool.call.completed` may carry as `card`: the NA-05 evidence card or a read receipt (union on `kind`). */
export type AiNativeToolCard = S["AiNativeToolCard"];
export type ReadGroup = S["ReadGroup"];
export type ReadLane = S["ReadLane"];
export type ReadLaneState = S["ReadLaneState"];

/* ------------------------------------------------------- S2 wave 2 types
 *
 * The frozen wave-2 contract (S2_W2_COMMON, DX-80…DX-86), as S2-B3 generated
 * it into `ai-native-session.d.ts`. S2-A1 first wrote these by hand against
 * the frozen text; they are aliases now, so a field the contract does not
 * publish does not exist in the browser.
 */

/** C06 value union (V11 §27.7, spec 05 §6): PRESENT with a decimal string, or a typed absence. */
export type AiNativeC06Value = S["AiNativeEvidenceValue"];
export type AiNativeC06Present = Extract<AiNativeC06Value, { state: "PRESENT" }>;
export type AiNativeC06Absent = Exclude<AiNativeC06Value, { state: "PRESENT" }>;
export type AiNativeProfileRef = S["AiNativeProfileRef"];
export type AiNativeRecordScope = S["AiNativeRecordScope"];
export type AiNativeRecordAuthor = S["AiNativeRecordAuthor"];
export type AiNativeObservation = S["AiNativeObservation"];
/** `POST observations` body: the observation minus the server fields; `idempotency_key` optional. */
export type AiNativeObservationCreateRequest = S["AiNativeObservationCreateRequest"];
export type AiNativeAssessment = S["AiNativeAssessment"];
export type AiNativeDecision = S["AiNativeDecision"];
export type AiNativeExposure = S["AiNativeExposure"];
export type AiNativeAlphaProfile = S["AiNativeAlphaProfile"];
/** `GET sessions/{session_id}/exposures` page: newest first, at most 50 rows, same page rules as the profile. */
export type AiNativeExposurePage = S["AiNativeExposurePage"];

/* ------------------------------------------------------------- S3 · ANX-03
 *
 * The frozen S3 contract (S3_COMMON DX-91…DX-99) as S3-B1 generated it:
 * market context bindings, bounded bars pages, episode sets, analysis jobs
 * with attempts / artifacts / usage, the ANALYSIS_RECEIPT tool card, the
 * snapshot `compute` axis and the `approval` interaction block.
 */

export type AiNativeMarketSourceKind = S["AiNativeMarketSourceKind"];
export type AiNativeMarketVenue = S["AiNativeMarketVenue"];
export type AiNativeMarketTimeframe = S["AiNativeMarketTimeframe"];
export type AiNativeCandleFeature = S["AiNativeCandleFeature"];
export type AiNativePredicateOp = S["AiNativePredicateOp"];
export type AiNativeUtcRange = S["AiNativeUtcRange"];
export type AiNativeBarGap = S["AiNativeBarGap"];
export type AiNativeBar = S["AiNativeBar"];
export type AiNativeMarketBinding = S["AiNativeMarketBinding"];
export type AiNativeMarketResolveRequest = S["AiNativeMarketResolveRequest"];
export type AiNativeBarsPage = S["AiNativeBarsPage"];
export type AiNativeEpisodePredicate = S["AiNativeEpisodePredicate"];
export type AiNativeEpisodeRequest = S["AiNativeEpisodeRequest"];
export type AiNativeEpisodeSet = S["AiNativeEpisodeSet"];
export type AiNativeEpisodeEvent = S["AiNativeEpisodeEvent"];
export type AiNativeAnalysisKind = S["AiNativeAnalysisKind"];
export type AiNativeAnalysisStatus = S["AiNativeAnalysisStatus"];
export type AiNativeAnalysisSpec = S["AiNativeAnalysisSpec"];
export type AiNativeAnalysisBudget = S["AiNativeAnalysisBudget"];
export type AiNativeAnalysisEstimate = S["AiNativeAnalysisEstimate"];
export type AiNativeAnalysisUsage = S["AiNativeAnalysisUsage"];
export type AiNativeAnalysisAttempt = S["AiNativeAnalysisAttempt"];
/** S3-B1-F1: how each limit was enforced on the worker host for one attempt (verbatim states). */
export type AiNativeAnalysisEnforcement = S["AiNativeAnalysisEnforcement"];
export type AiNativeAnalysisEnforcementState = AiNativeAnalysisEnforcement[string];
/** S3-B1-F1: the declarative row of a PLOT_SPEC artifact (`ai_native.artifact.plot_spec.v1`). */
export type AiNativePlotSpecRow = S["AiNativePlotSpecRow"];
export type AiNativeArtifactManifest = S["AiNativeArtifactManifest"];
export type AiNativeArtifactRow = S["AiNativeArtifactRow"];
export type AiNativeAnalysis = S["AiNativeAnalysis"];
export type AiNativeAnalysisCreateRequest = S["AiNativeAnalysisCreateRequest"];
export type AiNativeAnalysisSummary = S["AiNativeAnalysisSummary"];
export type AiNativeAnalysisListPage = S["AiNativeAnalysisListPage"];
export type AiNativeArtifactRowsPage = S["AiNativeArtifactRowsPage"];
/** The analysis refusal envelope: the module error plus typed `details` (queue position, available range, interaction id). */
export type AiNativeAnalysisErrorBody = S["AiNativeAnalysisError"];
export type AiNativeAnalysisErrorDetails = NonNullable<AiNativeAnalysisErrorBody["details"]>;
/** The card of an analysis tool call (`analysis.execute`, `market.find_episodes`), persisted on `tool.call.completed`. */
export type AiNativeAnalysisReceipt = S["AiNativeAnalysisReceipt"];
export type AiNativeComputeAxis = S["AiNativeComputeAxis"];
export type AiNativeInteractionApproval = S["AiNativeInteractionApproval"];
