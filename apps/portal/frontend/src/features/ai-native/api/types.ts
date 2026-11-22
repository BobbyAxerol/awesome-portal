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
/** S12-P10 (A2 §9.8): `POST assessments` body, the person's own assessment; `idempotency_key` optional. */
export type AiNativeAssessmentCreateRequest = S["AiNativeAssessmentCreateRequest"];
export type AiNativeAssessmentEvidenceStatus = AiNativeAssessment["evidence_status"];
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

/* ------------------------------------------------------------ S4-A1 · ANX-04
 *
 * Screen 02 Path A (S4_COMMON DX-111…DX-122, DX-127, DX-129 as S4-B1/B2
 * generated them): workspace drafts with immutable revisions, proposals,
 * restore, plot binding, previews, the picker read and the snapshot axes.
 */
export type AiNativeDraft = S["AiNativeDraft"];
export type AiNativeDraftRevision = S["AiNativeDraftRevision"];
export type AiNativeDraftRevisionHeader = S["AiNativeDraftRevisionHeader"];
export type AiNativeDraftRevisionListPage = S["AiNativeDraftRevisionListPage"];
export type AiNativeDraftListPage = S["AiNativeDraftListPage"];
export type AiNativeDraftCreateRequest = S["AiNativeDraftCreateRequest"];
export type AiNativeDraftOriginRequest = S["AiNativeDraftOriginRequest"];
export type AiNativeDraftRevisionCreateRequest = S["AiNativeDraftRevisionCreateRequest"];
export type AiNativeDraftRestoreRequest = S["AiNativeDraftRestoreRequest"];
export type AiNativeDraftWriteReceipt = S["AiNativeDraftWriteReceipt"];
export type AiNativeDraftsErrorBody = S["AiNativeDraftsError"];
export type AiNativeDraftsErrorDetails = NonNullable<AiNativeDraftsErrorBody["details"]>;
export type AiNativeProposal = S["AiNativeProposal"];
export type AiNativeProposalDetail = S["AiNativeProposalDetail"];
export type AiNativeProposalListPage = S["AiNativeProposalListPage"];
export type AiNativeProposalApplyRequest = S["AiNativeProposalApplyRequest"];
export type AiNativeProposalRejectRequest = S["AiNativeProposalRejectRequest"];
export type AiNativeProposalCard = S["AiNativeProposalCard"];
export type AiNativeProposalAxis = S["AiNativeProposalAxis"];
export type AiNativeDraftAxis = S["AiNativeDraftAxis"];
export type AiNativePreviewAxis = S["AiNativePreviewAxis"];
export type AiNativePlotBinding = S["AiNativePlotBinding"];
export type AiNativePlotBindingInput = S["AiNativePlotBindingInput"]; // W3A (QF-02-25): what a revision save may name
export type AiNativePreview = S["AiNativePreview"];
export type AiNativePreviewPoint = S["AiNativePreviewPoint"];
export type AiNativePreviewPins = S["AiNativePreviewPins"];
export type AiNativePreviewPinValue = S["AiNativePreviewPinValue"];
export type AiNativePreviewListPage = S["AiNativePreviewListPage"];
export type AiNativePreviewCreateRequest = S["AiNativePreviewCreateRequest"];
export type AiNativePreviewReceiptCard = S["AiNativePreviewReceiptCard"];
export type AiNativeAuthoringSources = S["AiNativeAuthoringSources"];
export type AiNativeAuthoringErrorBody = S["AiNativeAuthoringError"];
/* end S4-A1 */

/* ------------------------------------------------------------- S4-A2 · 03
 *
 * Screen 03 Refine candidate (S4_COMMON DX-118, DX-123…DX-125, DX-129) as
 * S4-B2 generated them: Check candidate records with the upstream parse and
 * gate receipts verbatim, Register DRAFT receipts and the typed authoring
 * refusal details. Drafts, previews and the picker read reuse the S4-A1
 * aliases above. Aliases only.
 */
// S4-A2
export type AiNativeDraftValidationAxis = S["AiNativeDraftValidationAxis"];
export type AiNativeSourceRef = S["AiNativeSourceRef"];
export type AiNativeValidation = S["AiNativeValidation"];
export type AiNativeValidationOutcome = S["AiNativeValidationOutcome"];
export type AiNativeValidationCreateRequest = S["AiNativeValidationCreateRequest"];
export type AiNativeUpstreamGates = S["AiNativeUpstreamGates"];
export type AiNativeUpstreamGate = S["AiNativeUpstreamGate"];
export type AiNativeUpstreamParse = S["AiNativeUpstreamParse"];
export type AiNativeRegistrationCreateRequest = S["AiNativeRegistrationCreateRequest"];
export type AiNativeRegistrationReceipt = S["AiNativeRegistrationReceipt"];
export type AiNativeAuthoringErrorDetails = NonNullable<S["AiNativeAuthoringError"]["details"]>;
// end S4-A2

/* ------------------------------------------------------------- S5-A1 · 04
 *
 * Screen 04 Verify with QuantBT (S5_COMMON DX-139…DX-158 frozen contract) as
 * S5-B1 generated it: experiments, immutable plan revisions, approvals and
 * receipts, dispatch commands with attempts, reconcile receipts and the live
 * observation, the session axes and the experiments refusal. Aliases only.
 */
// S5-A1
export type AiNativeExperiment = S["AiNativeExperiment"];
export type AiNativeExperimentDetail = S["AiNativeExperimentDetail"];
export type AiNativeExperimentListPage = S["AiNativeExperimentListPage"];
export type AiNativeExperimentCreateRequest = S["AiNativeExperimentCreateRequest"];
export type AiNativeExperimentCreateResult = S["AiNativeExperimentCreateResult"];
export type AiNativeExperimentAxis = S["AiNativeExperimentAxis"];
export type AiNativeExperimentRuntime = S["AiNativeExperimentRuntime"];
export type AiNativeExperimentPlanCard = S["AiNativeExperimentPlanCard"];
export type AiNativeProbeSpec = S["AiNativeProbeSpec"];
export type AiNativeProbeSpecInput = S["AiNativeProbeSpecInput"];
export type AiNativeProbePinsInput = S["AiNativeProbePinsInput"];
export type AiNativePlanRevision = S["AiNativePlanRevision"];
export type AiNativePlanRevisionHeader = S["AiNativePlanRevisionHeader"];
export type AiNativePlanCompileRequest = S["AiNativePlanCompileRequest"];
export type AiNativePlanNode = S["AiNativePlanNode"];
export type AiNativePlanBudget = S["AiNativePlanBudget"];
export type AiNativePlanCompilationStatus = S["AiNativePlanCompilationStatus"];
export type AiNativeApproval = S["AiNativeApproval"];
export type AiNativeApprovalCreateRequest = S["AiNativeApprovalCreateRequest"];
export type AiNativeApprovalReceipt = S["AiNativeApprovalReceipt"];
export type AiNativeApprovalAxis = S["AiNativeApprovalAxis"];
export type AiNativeCommandSummary = S["AiNativeCommandSummary"];
export type AiNativeCommandState = S["AiNativeCommandState"];
export type AiNativeCommandRead = S["AiNativeCommandRead"];
export type AiNativeCommandObservation = S["AiNativeCommandObservation"];
export type AiNativeCommandEvidenceState = S["AiNativeCommandEvidenceState"];
export type AiNativeDispatchAttempt = S["AiNativeDispatchAttempt"];
export type AiNativeDispatchOutcome = S["AiNativeDispatchOutcome"];
export type AiNativeReconcileReceipt = S["AiNativeReconcileReceipt"];
export type AiNativePreflightRefusal = S["AiNativePreflightRefusal"]; // A3-D F41
export type AiNativeReconcileAnswer = S["AiNativeReconcileAnswer"];
export type AiNativeCommandReconcileRequest = S["AiNativeCommandReconcileRequest"];
export type AiNativeCommandReconcileResult = S["AiNativeCommandReconcileResult"];
export type AiNativeCommandRetryDispatchRequest = S["AiNativeCommandRetryDispatchRequest"];
export type AiNativeCommandRetryDispatchResult = S["AiNativeCommandRetryDispatchResult"];
export type AiNativeExperimentsErrorBody = S["AiNativeExperimentsError"];
export type AiNativeExperimentsErrorDetails = NonNullable<AiNativeExperimentsErrorBody["details"]>;
// end S5-A1

/* ------------------------------------------------------------- S6-A1 · 04
 *
 * Screen 04 batch (S6_COMMON DX-166…DX-187 frozen contract) as S6-B1
 * generated it: batch specs, node views with derived states, counts in seven
 * parts, run budget, dispatch control, pacing / control / revoke / cancel
 * receipts, Run the rest, steer and remaining-plan requests, the explicit
 * selection. Aliases only.
 */
// S6-A1
export type AiNativeBatchSpec = S["AiNativeBatchSpec"];
export type AiNativeBatchConfig = S["AiNativeBatchConfig"];
export type AiNativeBatchComparison = S["AiNativeBatchComparison"];
export type AiNativeNodeView = S["AiNativeNodeView"];
export type AiNativeNodeState = S["AiNativeNodeState"];
export type AiNativeNodeAttention = S["AiNativeNodeAttention"];
export type AiNativeExperimentCounts = S["AiNativeExperimentCounts"];
export type AiNativeRunBudget = S["AiNativeRunBudget"];
export type AiNativeDispatchControl = S["AiNativeDispatchControl"];
export type AiNativePacingReceipt = S["AiNativePacingReceipt"];
export type AiNativeApprovalRevocation = S["AiNativeApprovalRevocation"];
export type AiNativeRunCancelSummary = S["AiNativeRunCancelSummary"];
export type AiNativeReuseVerification = S["AiNativeReuseVerification"];
export type AiNativeControlReceipt = S["AiNativeControlReceipt"];
export type AiNativeRevokeReceipt = S["AiNativeRevokeReceipt"];
export type AiNativeRunCancelReceipt = S["AiNativeRunCancelReceipt"];
export type AiNativeDispatchRemainingResult = S["AiNativeDispatchRemainingResult"];
export type AiNativeRemainingPlanRequest = S["AiNativeRemainingPlanRequest"];
export type AiNativePlanSteerRequest = S["AiNativePlanSteerRequest"];
export type AiNativeSteer = S["AiNativeSteer"];
export type AiNativeDispatchRemainingRequest = S["AiNativeDispatchRemainingRequest"];
export type AiNativeExperimentControlRequest = S["AiNativeExperimentControlRequest"];
export type AiNativeApprovalRevokeRequest = S["AiNativeApprovalRevokeRequest"];
export type AiNativeCommandRunCancelRequest = S["AiNativeCommandRunCancelRequest"];
export type AiNativeSelected = S["Selected"];
// end S6-A1

/* ------------------------------------------------------------- S7-A2 · 05
 *
 * ANX-07 readout, reviews and research memory (S7_COMMON DX-199…DX-221
 * frozen contract) as S7-B1 generated it: the readout read model, review
 * attempts and receipts, finding checks, widened records (role, check,
 * retracted, REJECTED, derived effects), retraction receipts, research
 * lineage, the MEMORY_PROPOSAL card, capsule export and compactions (schemas
 * for B2) and the memory refusal with its typed details. Aliases only; shared
 * by screens 05 and 06.
 */
// S7-A2
export type AiNativeReviewState = S["AiNativeReviewState"];
export type AiNativeReviewScope = S["AiNativeReviewScope"];
export type AiNativeReviewRequest = S["AiNativeReviewRequest"];
export type AiNativeReviewEvidenceRead = S["AiNativeReviewEvidenceRead"];
export type AiNativeFindingCheck = S["AiNativeFindingCheck"];
export type AiNativeFindingCheckResult = S["AiNativeFindingCheckResult"];
export type AiNativeReviewOutput = S["AiNativeReviewOutput"];
export type AiNativeReviewAttempt = S["AiNativeReviewAttempt"];
export type AiNativeReviewAttemptReceipt = S["AiNativeReviewAttemptReceipt"];
export type AiNativeReadout = S["AiNativeReadout"];
export type AiNativeReadoutScope = S["AiNativeReadoutScope"];
export type AiNativeReadoutQuestion = S["AiNativeReadoutQuestion"];
export type AiNativeReadoutRan = S["AiNativeReadoutRan"];
export type AiNativeReadoutNode = S["AiNativeReadoutNode"];
export type AiNativeReadoutRun = S["AiNativeReadoutRun"];
export type AiNativeReadoutCounts = S["AiNativeReadoutCounts"];
export type AiNativeReadoutSourced = S["AiNativeReadoutSourced"];
export type AiNativeReadoutComparisons = S["AiNativeReadoutComparisons"];
export type AiNativeDiagnosisRow = S["AiNativeDiagnosisRow"];
export type AiNativeReadoutLimit = S["AiNativeReadoutLimit"];
export type AiNativeReadoutReview = S["AiNativeReadoutReview"];
export type AiNativeExposureUnit = S["AiNativeExposureUnit"];
export type AiNativeObservationRole = S["AiNativeObservationRole"];
export type AiNativeValueCheck = S["AiNativeValueCheck"];
export type AiNativeRecordRetracted = S["AiNativeRecordRetracted"];
export type AiNativeDecisionRejected = S["AiNativeDecisionRejected"];
export type AiNativeDecisionProposedEffects = S["AiNativeDecisionProposedEffects"];
export type AiNativeDecisionKind = S["DecisionKind"];
export type AiNativeDecisionState = S["DecisionState"];
export type AiNativeDecisionCreateRequest = S["AiNativeDecisionCreateRequest"];
export type AiNativeDecisionAcceptRequest = S["AiNativeDecisionAcceptRequest"];
export type AiNativeDecisionAcceptResult = S["AiNativeDecisionAcceptResult"];
export type AiNativeDecisionRejectRequest = S["AiNativeDecisionRejectRequest"];
export type AiNativeRecordRetraction = S["AiNativeRecordRetraction"];
export type AiNativeRecordRetractRequest = S["AiNativeRecordRetractRequest"];
export type AiNativeResearchRelation = S["AiNativeResearchRelation"];
export type AiNativeResearchLineage = S["AiNativeResearchLineage"];
export type AiNativeResearchLineageNode = S["AiNativeResearchLineageNode"];
export type AiNativeResearchEdge = S["AiNativeResearchEdge"];
export type AiNativeRegistryLifecycle = S["AiNativeRegistryLifecycle"];
export type AiNativeDraftResearchContext = S["AiNativeDraftResearchContext"];
export type AiNativeMemoryProposalCard = S["AiNativeMemoryProposalCard"];
export type AiNativeAttemptContext = S["AiNativeAttemptContext"];
export type AiNativeCapsuleTarget = S["AiNativeCapsuleTarget"];
export type AiNativeCapsuleExportRequest = S["AiNativeCapsuleExportRequest"];
export type AiNativeCapsuleManifest = S["AiNativeCapsuleManifest"];
export type AiNativeCapsuleExportReceipt = S["AiNativeCapsuleExportReceipt"];
export type AiNativeCompaction = S["AiNativeCompaction"];
export type AiNativeCompactionPage = S["AiNativeCompactionPage"];
export type AiNativeMemoryErrorBody = S["AiNativeMemoryError"];
export type AiNativeMemoryErrorDetails = NonNullable<AiNativeMemoryErrorBody["details"]>;
export type AiNativeProfileConflictErrorBody = S["AiNativeProfileConflictError"];
// end S7-A2
// S11-B4 (BR-116, BR-83, BR-85, BR-112)
export type AiNativeCapsuleList = S["AiNativeCapsuleList"];
export type AiNativeCapsuleSummary = S["AiNativeCapsuleSummary"];
export type AiNativeCapsuleSelection = S["AiNativeCapsuleSelection"];
export type AiNativeCapsuleImportRequest = S["AiNativeCapsuleImportRequest"];
export type AiNativeCapsuleImport = S["AiNativeCapsuleImport"];
export type AiNativeCapsuleImportReceipt = S["AiNativeCapsuleImportReceipt"];
export type AiNativeBranch = S["AiNativeBranch"];
export type AiNativeBranchList = S["AiNativeBranchList"];
export type AiNativeBranchCreateRequest = S["AiNativeBranchCreateRequest"];
export type AiNativeBranchCreateResult = S["AiNativeBranchCreateResult"];
export type AiNativeEvaluationScope = S["AiNativeEvaluationScope"];
export type AiNativeEvaluationScopeSwitchRequest = S["AiNativeEvaluationScopeSwitchRequest"];
export type AiNativeEvaluationScopeSwitchResult = S["AiNativeEvaluationScopeSwitchResult"];
// end S11-B4
// S11-F1 (01 Edit brief, 05 Compare with baseline, Context level)
export type AiNativeBrief = S["AiNativeBrief"];
export type AiNativeBriefFields = S["AiNativeBriefFields"];
export type AiNativeBriefRevision = S["AiNativeBriefRevision"];
export type AiNativeBriefSaveRequest = S["AiNativeBriefSaveRequest"];
export type AiNativeBriefSaveResult = S["AiNativeBriefSaveResult"];
export type AiNativeBaselineComparability = S["AiNativeBaselineComparability"];
export type AiNativeBaselinePair = S["AiNativeBaselinePair"];
export type AiNativeBaselineFact = S["AiNativeBaselineFact"];
export type AiNativeBaselineSide = S["AiNativeBaselineSide"];
export type AiNativeEffortLevel = S["AiNativeEffortLevel"];
// end S11-F1

/* ------------------------------------------------------------- S8-A1
 *
 * ANX-08 provider capability, egress consent, provider preference and usage
 * v2 (S8_COMMON DX-236…DX-248 frozen contract) as S8-B1 generated it: the
 * provider axis, the sanitized capability read (connections by index, never
 * a connection_ref), consents and their page, the session preference, the
 * per-attempt provider binding projection, receipt facts, cost-or-unknown,
 * metrics with denominators and the actor usage summary. Aliases only;
 * shared by every screen's Context panel, Details drawer and conversation.
 */
// S8-A1
export type AiNativeProviderAxis = S["AiNativeProviderAxis"];
export type AiNativeEgressClass = S["AiNativeEgressClass"];
export type AiNativeEgressRule = S["AiNativeEgressRule"];
export type AiNativeProviderSelectionSource = S["AiNativeProviderSelectionSource"];
export type AiNativeProviderCapabilities = S["AiNativeProviderCapabilities"];
export type AiNativeProviderProfile = S["AiNativeProviderProfile"];
export type AiNativeProviderConnection = AiNativeProviderCapabilities["connections"][number];
export type AiNativeCapabilityAbsence = S["AiNativeCapabilityAbsence"];
export type AiNativeProfileNotAdmittedReason = S["AiNativeProfileNotAdmittedReason"];
export type AiNativeOptionalIntegration = S["AiNativeOptionalIntegration"];
export type AiNativeProviderPreference = S["AiNativeProviderPreference"];
export type AiNativeProviderPreferenceRequest = S["AiNativeProviderPreferenceRequest"];
export type AiNativeEgressConsent = S["AiNativeEgressConsent"];
export type AiNativeEgressConsentPage = S["AiNativeEgressConsentPage"];
export type AiNativeEgressConsentRequest = S["AiNativeEgressConsentRequest"];
export type AiNativeEgressConsentRevokeRequest = S["AiNativeEgressConsentRevokeRequest"];
export type AiNativeUsageCost = S["AiNativeUsageCost"];
export type AiNativeCostReason = S["AiNativeCostReason"];
export type AiNativeUsageMetric = S["AiNativeUsageMetric"];
export type AiNativeUsageMetrics = S["AiNativeUsageMetrics"];
export type AiNativeAttemptProvider = S["AiNativeAttemptProvider"];
export type AiNativeReceiptFacts = S["AiNativeReceiptFacts"];
export type AiNativeActorUsageSummary = S["AiNativeActorUsageSummary"];
export type AttemptUsage = S["AttemptUsage"];
export type TaskUsage = S["TaskUsage"];
export type UsageCounters = S["UsageCounters"];
// end S8-A1

// S10-A1 · aliases for the S10 wave-1 contract (B1 live state and control, B2 memory / exposure / profile, C1 send action).
/** B1 (DX-293): why a snapshot went out of date; ANALYSIS_CHANGED / SELECTION_CHANGED are S10. */
export type InvalidationReason = S["InvalidationReason"];
/** B1 (DX-293): the entity an invalidation names (facts for an ETag re-read only). */
export type InvalidationSubject = S["InvalidationSubject"];
export type AiNativeAnalysisCancelResult = S["AiNativeAnalysisCancelResult"];
export type AiNativeViewSelection = S["AiNativeViewSelection"];
export type AiNativeViewSelectionRequest = S["AiNativeViewSelectionRequest"];
/** B2 (BR-33, DX-295): the acceptance of an AGENT proposal on a record. */
export type AiNativeRecordAccepted = S["AiNativeRecordAccepted"];
export type AiNativeRecordAcceptance = S["AiNativeRecordAcceptance"];
/** B2 (BR-84): core idea / invariants. */
export type AiNativeCoreEntry = S["AiNativeCoreEntry"];
export type AiNativeProfileCore = S["AiNativeProfileCore"];
export type AiNativeCoreEntryCreateRequest = S["AiNativeCoreEntryCreateRequest"];
export type AiNativeCoreApproveRequest = S["AiNativeCoreApproveRequest"];
export type AiNativeCoreApproveResult = S["AiNativeCoreApproveResult"];
/** B2 (BR-31): guide v1.1 §17.6 facts of an exposure row (CONTEXT_V1). */
export type AiNativeExposureFacts = S["AiNativeExposureFacts"];
/** C1 (BR-94): the user action a send came from. */
export type MessageSendActionId = NonNullable<S["MessageSendRequest"]["action_id"]>;
// end S10-A1

// S11-B5 · aliases for the consented batch continuation (BR-76) of screen 04.
/** BR-76: derived on every read (NONE / ACTIVE / HELD / STOPPED / DONE); never stored, never a dispatch by itself. */
export type AiNativeBatchContinuation = S["AiNativeBatchContinuation"];
export type AiNativeBatchContinuationState = S["AiNativeBatchContinuationState"];
export type AiNativeBatchContinuationRequest = S["AiNativeBatchContinuationRequest"];
export type AiNativeBatchContinuationReceipt = S["AiNativeBatchContinuationReceipt"];
/* A3 W2D (A3 §7.1, §7.6): the full verification an experiment records for its probe run. */
export type AiNativeFullVerification = S["AiNativeFullVerification"];
export type AiNativeFullVerificationRecordRequest = S["AiNativeFullVerificationRecordRequest"];
export type AiNativeFullVerificationReceipt = S["AiNativeFullVerificationReceipt"];
export type AiNativeExperimentFullVerificationAxis = S["AiNativeExperimentFullVerificationAxis"];
// end S11-B5
// S11-B1 · aliases for the drafts / authoring closeout (BR-49, BR-59, BR-60, BR-61, BR-115).
/** BR-59: `ALPHA_CONTRACT["version"]` as the draft declares it; never a registered version. */
export type AiNativeDraftVersionLabel = S["AiNativeDraftVersionLabel"];
export type AiNativeDraftContractParseSummary = S["AiNativeDraftContractParseSummary"];
export type AiNativeDraftLineSpan = S["AiNativeDraftLineSpan"];
/** BR-60: the per-revision contract read (declarations with fixed / default / suggested / user-selected kept apart). */
export type AiNativeDraftRevisionContract = S["AiNativeDraftRevisionContract"];
/** A3 U-R3 (BR-11): the registered bytes of one version, or its typed absence (no text). */
export type AiNativeRegisteredSource = S["AiNativeRegisteredSource"];
export type AiNativeDraftContractParameter = S["AiNativeDraftContractParameter"];
export type AiNativeDraftParameterDeclaration = S["AiNativeDraftParameterDeclaration"];
/** BR-49: the session-less affordances of screen 02's cold entry. */
export type AiNativeDraftColdEntry = S["AiNativeDraftColdEntry"];
/** BR-61: the latest Check candidate record of one revision, bound to its digest. */
export type AiNativeValidationLatest = S["AiNativeValidationLatest"];
// end S11-B1
// S11-A1
/** B4 BR-101: usage totals by an existing capability (WORKSPACE only for a Portal ADMIN; else own totals with a typed reason). */
export type AiNativeUsageTotals = S["AiNativeUsageTotals"];
// end S11-A1
// S12-P4B · aliases for the S12-P2A / P2B contracts the browser now consumes.
/** QF-SH-13: cancel an open question card at the revision read; the answer is the CANCELLED card and its STOPPED task. */
export type InteractionCancelRequest = S["InteractionCancelRequest"];
export type InteractionCancelResult = S["InteractionCancelResult"];
/** QF-00-07: the Loop Map's counts of the reader's own rows (scope ACTOR); a flag-off part is null and named in `absent`. */
export type AiNativeLoopSummary = S["AiNativeLoopSummary"];
export type AiNativeLoopSummaryPart = S["AiNativeLoopSummaryPart"];
/** QF-04-14: consent / execution / runner presence of a consented continuation and the driver the page follows. */
export type AiNativeBatchRunnerStatus = S["AiNativeBatchRunnerStatus"];
/** QF-BE-12: the reader's own preferences (display and defaults only; never a grant). */
export type AiNativeUserPreferences = S["AiNativeUserPreferences"];
export type AiNativeUserPreferenceValues = S["AiNativeUserPreferenceValues"];
export type AiNativeUserPreferencesSaveRequest = S["AiNativeUserPreferencesSaveRequest"];
export type AiNativeUserPreferencesSaveResult = S["AiNativeUserPreferencesSaveResult"];
// end S12-P4B
// A3-G (B4, B1): the shell's availability read and the Run Library's run origins.
export type AiNativeAvailability = S["AiNativeAvailability"];
export type AiNativeRunOrigin = S["AiNativeRunOrigin"];
export type AiNativeRunOrigins = S["AiNativeRunOrigins"];
// end A3-G
