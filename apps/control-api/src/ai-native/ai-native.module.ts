/**
 * AI Native ANX-01 wiring lists, spread into `AppModule.register` (additive
 * hunk). Registering them mounts the routes behind `FEATURE_AI_NATIVE`
 * (default off, 404 `AI_NATIVE_NOT_ENABLED`) and starts no worker, socket or
 * provider connection while the flag is off. The fixture bridge is selected
 * only by `FEATURE_AI_NATIVE_FIXTURE_BRIDGE`; otherwise every turn fails typed
 * with `PROVIDER_UNAVAILABLE` until a Bobby-owned provider adapter exists.
 *
 * NA-05: exactly one evidence reader is bound for `research.read_evidence`.
 * `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` "true" binds the labelled
 * `FixtureEvidenceReader`; otherwise `ResearchEvidenceReader` reads the
 * Research Evidence Hub through the already-provided `ResearchEvidenceService`
 * (read-only), so a session never mixes REAL and FIXTURE evidence.
 *
 * S2 (ANX-02): the same flag picks REAL or FIXTURE for every research reader
 * of the registry tools (DX-72, DX-75); readers are resolved per call through
 * `AI_NATIVE_TOOL_READERS`, a `ModuleRef` lookup that answers null for a
 * token nothing binds.
 */

import type { Provider, Type } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";

import type { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";
import { AiNativeEnabledGuard } from "./ai-native-enabled.guard";
import { AI_NATIVE_BRIDGE, AI_NATIVE_STORE } from "./ai-native.tokens";
import type { AgentBridgePort } from "./bridge/contract";
import { FixtureBridge } from "./bridge/fixture-bridge";
import { UnavailableBridge } from "./bridge/port";
import { AiNativeClock } from "./clock";
import { AI_NATIVE_EVIDENCE_READER, type AiNativeEvidenceReader, FixtureEvidenceReader, ResearchEvidenceReader } from "./context/evidence-reader";
import { AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "./context/ref-access";
import { ReaderRefAccess, refAccessFor } from "./context/reader-ref-access"; // S9-F12 (BR-29, Q-10)
import { AiNativeEventsFanout } from "./events.fanout";
import { AgentGateway } from "./gateway/agent-gateway";
import { AiNativeToolExecutor } from "./gateway/tools";
import { AI_NATIVE_TOOL_READERS } from "./gateway/tools";
import { AI_NATIVE_TURN_RELEASE, AiNativeInteractionExpiry } from "./gateway/interaction-expiry"; // S11-K2 (A: 5.5)
import type { ToolReaderResolver } from "./gateway/tool-registry";
import { AI_NATIVE_ALPHA_READER, FixtureAlphaReader, ResearchAlphaReader } from "./context/readers/alpha";
import { AI_NATIVE_CAPABILITIES_READER, FixtureCapabilitiesReader, ResearchCapabilitiesReader } from "./context/readers/capabilities";
import { AI_NATIVE_EVIDENCE_BUNDLE_READER, FixtureEvidenceBundleReader, ResearchEvidenceBundleReader } from "./context/readers/evidence";
import { AI_NATIVE_RUN_LIBRARY_READER, FixtureRunLibraryReader, ResearchRunLibraryReader } from "./context/readers/run-library";
import { AI_NATIVE_RUN_SPEC_READER, FixtureRunSpecReader, ResearchRunSpecReader } from "./context/readers/run-spec";
import { AI_NATIVE_SPLIT_READER, FixtureSplitReader, ResearchSplitReader } from "./context/readers/split";
// S2-B2 readers (V11 §12 groups 7-12, lexical discovery).
import { AI_NATIVE_COMPARE_READER, AI_NATIVE_LINEAGE_READER, FixtureCompareReader, FixtureLineageReader, ResearchCompareReader, ResearchLineageReader } from "./context/readers/compare-lineage";
import { AI_NATIVE_FREEZE_READER, FixtureFreezeReader, ResearchFreezeReader } from "./context/readers/freeze";
import {
  AI_NATIVE_LEXICAL_INDEX,
  AI_NATIVE_LEXICAL_SOURCE,
  AI_NATIVE_LEXICAL_STORE,
  AiNativeLexicalIndex,
  AiNativeLexicalIndexRepository,
  AiNativeLexicalMemoryStore,
  FixtureLexicalSource,
  RunLibraryLexicalSource,
  type LexicalIndexStore,
} from "./context/readers/lexical-index";
import { AI_NATIVE_REPLAY_READER, FixtureReplayReader, ResearchReplayReader } from "./context/readers/replay";
// S10-C1 (BR-27): the run progress reader and the flag gate of the BR-27 reads.
import { AI_NATIVE_RUN_PROGRESS_READER, FixtureRunProgressReader, ResearchRunProgressReader } from "./context/readers/run-progress";
import { AI_NATIVE_READ_VIEWS_GATE, readViewsGateFor } from "./gateway/read-gate";
import {
  AI_NATIVE_RELEASE_CANDIDATE_READER,
  AI_NATIVE_REPORT_READER,
  FixtureReleaseCandidateReader,
  FixtureReportReader,
  ResearchReleaseCandidateReader,
  ResearchReportReader,
} from "./context/readers/reports";
import { AI_NATIVE_REGISTERED_SOURCE_READER, FixtureRegisteredSourceReader, ResearchRegisteredSourceReader } from "./context/readers/alpha-source"; // A3 U-R3
import { AI_NATIVE_SEARCH_READER, FixtureSearchReader, ResearchSearchReader } from "./context/readers/search";
import { AI_NATIVE_SERIES_READER, FixtureSeriesReader, ResearchSeriesReader } from "./context/readers/series";
import { AiNativeTurnWorker } from "./gateway/turn-worker";
import { AiNativeMessageService } from "./message.service";
import { AiNativeSessionController } from "./session.controller";
import { AiNativeSessionRepository } from "./session.repository";
import { AiNativeSessionService } from "./session.service";
// S2-B3: profile records, decisions and the exposure ledger (migration 147).
import { AiNativeExposureService } from "./profile/exposure.service";
import { AiNativeProfileController } from "./profile/profile.controller";
import { AI_NATIVE_PROFILE_STORE, AiNativeProfileRepository } from "./profile/profile.repository";
import { AiNativeProfileService } from "./profile/profile.service";
// S3-B1: market context, analysis jobs, governor, dispatch and the worker ingress (migration 148).
import { ExecutionMarketCandlesService } from "../execution/market-candles.service";
import { ResearchDatasetBarsClient } from "../research/dataset-bars.client";
import { ResearchDatasetIndexClient } from "../research/dataset-index.client";
import { AiNativeAnalysisIngressController } from "./analysis/analysis-ingress.controller";
import { AiNativeAnalysisController, AiNativeAnalysisEnabledGuard } from "./analysis/analysis.controller";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "./analysis/analysis.ingest";
import {
  AI_NATIVE_ANALYSIS_TRANSPORT,
  AI_NATIVE_APPROVAL_HANDLER,
  AI_NATIVE_COMPUTE_AXIS,
  AI_NATIVE_DATASET_BARS,
  AI_NATIVE_DATASET_METADATA,
  AI_NATIVE_VENUE_CANDLES,
  type AiNativeAnalysisTransport,
  UnavailableAnalysisTransport,
} from "./analysis/analysis.ports";
import { AiNativeAnalysisRepository } from "./analysis/analysis.repository";
import { AiNativeAnalysisService } from "./analysis/analysis.service";
import { AI_NATIVE_ANALYSIS_STORE, type AiNativeAnalysisStore } from "./analysis/analysis.store";
import { AI_NATIVE_ANALYSIS_TOOL_SERVICES, type AiNativeAnalysisToolServices } from "./analysis/analysis.tools";
import { AiNativeAnalysisGovernor } from "./analysis/governor.service";
import { LocalSubprocessRunner } from "./analysis/local-runner";
import { FileStagingAnalysisTransport } from "./analysis/file-transport"; // S11-B3 (BR-36)
import { AiNativeWorkerFence } from "./analysis/worker-fence"; // A4-D
// S11-B3 (F14-05): the run status projection store and its projector (taken optionally by the command read and the pacing service).
import { AI_NATIVE_RUN_STATUS_STORE, AiNativeRunStatusProjector, AiNativeRunStatusRepository } from "./experiments/dispatch/run-status.projection";
import { AiNativeMarketContextService } from "./analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "./analysis/outbox.service";
// S4-B1: workspace drafts, revisions, proposals and restore (migration 149).
import { AiNativeDraftsController, AiNativeDraftsEnabledGuard } from "./drafts/drafts.controller";
import { AI_NATIVE_DRAFT_AXIS } from "./drafts/drafts.ports";
import { AiNativeDraftsRepository } from "./drafts/drafts.repository";
import { AiNativeDraftsService } from "./drafts/drafts.service";
import { AI_NATIVE_DRAFTS_STORE } from "./drafts/drafts.store";
import { AI_NATIVE_DRAFT_TOOL_SERVICES, type AiNativeDraftToolServices } from "./drafts/drafts.tools";
import { AiNativeProposalsService } from "./drafts/proposals.service";
import { AiNativeDraftTemplates } from "./drafts/templates";
// S4-B2: previews, Check candidate, Register as draft and sources (migration 150).
import { AI_NATIVE_PREVIEW_JOB_BUILDER } from "./analysis/analysis.ports";
import { AI_NATIVE_DRAFT_PREVIEW_AXIS, AI_NATIVE_DRAFT_REGISTRATION_LOOKUP, AI_NATIVE_DRAFT_VALIDATION_LOOKUP } from "./drafts/drafts.ports";
import { AiNativeAuthoringAxis } from "./authoring/authoring.axis";
import {
  AiNativeAuthoringController,
  AiNativeAuthoringEnabledGuard,
  AiNativePreviewController,
  AiNativePreviewEnabledGuard,
} from "./authoring/authoring.controller";
import { AiNativeAuthoringInvalidation } from "./authoring/authoring.invalidation";
import { AiNativeAuthoringRepository } from "./authoring/authoring.repository";
import { AI_NATIVE_AUTHORING_STORE } from "./authoring/authoring.store";
import { AI_NATIVE_AUTHORING_TOOL_SERVICES, type AiNativeAuthoringToolServices } from "./authoring/authoring.tools";
import { AiNativePreviewJobs } from "./authoring/preview.jobs";
import { AiNativePreviewService } from "./authoring/preview.service";
import { AiNativeRegistrationService } from "./authoring/registration.service";
import { AiNativeSourcesService } from "./authoring/sources.service";
import { AiNativeValidationService } from "./authoring/validation.service";
// S5-B1 (ANX-05): experiments, plan revisions, approval (dispatch intent).
import { AiNativeExperimentCompileService } from "./experiments/compile.service";
import { AiNativeExperimentAxis } from "./experiments/experiments.axis";
import {
  AiNativeDispatchEnabledGuard,
  AiNativeExperimentApprovalsController,
  AiNativeExperimentsController,
  AiNativeExperimentsEnabledGuard,
} from "./experiments/experiments.controller";
import { AI_NATIVE_DISPATCHER, AI_NATIVE_EXPERIMENT_AXIS, NotStartedDispatcher } from "./experiments/experiments.ports";
import { AiNativeExperimentsRepository } from "./experiments/experiments.repository";
import { AiNativeExperimentsService } from "./experiments/experiments.service";
import { AiNativeFullVerificationService } from "./experiments/full-verification.service"; // A3 W2D
import { AI_NATIVE_EXPERIMENTS_STORE } from "./experiments/experiments.store";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES, type AiNativeExperimentToolServices } from "./experiments/experiments.tools";
import { AiNativeCommandReadService } from "./experiments/dispatch/command-read.service";
import { AiNativeCommandDispatchController, AiNativeCommandsController } from "./experiments/dispatch/commands.controller";
import { AiNativeDispatcherService } from "./experiments/dispatch/dispatcher.service";
import { FixtureRunAdmission } from "./experiments/dispatch/fixture-run-admission";
import { RealRunAdmission } from "./experiments/dispatch/real-run-admission";
import { AI_NATIVE_RUN_SETUP_PRODUCER, ResearchRouteRunSetupProducer } from "./experiments/run-setup.producer"; // S12-P2B (BR-64, BR-65)
import { AiNativeCommandsService } from "./experiments/dispatch/reconcile.service";
import { AI_NATIVE_RUN_ADMISSION, AI_NATIVE_RUN_COMMAND_LOOKUP, UnavailableCommandLookup, type AiNativeRunAdmission, type AiNativeRunCommandLookup } from "./experiments/dispatch/run-admission.port";
import { RealCommandLookup } from "./experiments/dispatch/real-command-lookup"; // A3 U-R1
import { AiNativeIntentResolver } from "./experiments/dispatch/intent-resolve"; // A3 U-R1 (F36)
// S6-B1 (ANX-06): batch routes 10–11, the batch flag guard and the default pacing port.
import { AiNativeBatchEnabledGuard, AiNativeExperimentBatchController } from "./experiments/experiments.controller";
import { AI_NATIVE_DISPATCH_PACING, UnavailablePacing } from "./experiments/experiments.ports";
// S6-B2 (ANX-06): pacing, routes 12–15 (Run the rest, controls, revoke, cancel run).
import {
  AiNativeCommandRunCancelController,
  AiNativeExperimentControlsController,
  AiNativeExperimentDispatchRemainingController,
  AiNativeRunCancelEnabledGuard,
} from "./experiments/dispatch/batch.controller";
import { AiNativeExperimentControlsService } from "./experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "./experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatchPacingService } from "./experiments/dispatch/pacing.service";
import { AiNativeApprovalRevokeService } from "./experiments/dispatch/revoke.service";
import { AiNativeRunCancelService } from "./experiments/dispatch/run-cancel.service";
// S7-B1 (ANX-07): memory store, finding check, readout / review / lineage services, agent memory tools, the review axis, routes S7-1…S7-3.
import { AiNativeMemoryRepository } from "./memory/memory.repository";
import { AI_NATIVE_MEMORY_STORE } from "./memory/memory.store";
import { AI_NATIVE_FINDING_CHECK, AI_NATIVE_PROFILE_ANCESTRY, AiNativeEvidenceFindingCheck } from "./memory/memory.ports";
import { AiNativeLineageService } from "./memory/lineage.service";
import { AiNativeReadoutService } from "./memory/readout.service";
import { AiNativeReviewsService } from "./memory/reviews.service";
import { AiNativeMemoryProposalsService } from "./memory/proposals.service";
import { AI_NATIVE_MEMORY_AXIS, AiNativeMemoryAxis } from "./memory/memory.axis";
import { AI_NATIVE_MEMORY_TOOL_SERVICES, type AiNativeMemoryToolServices } from "./memory/memory.tools";
import { AiNativeReadoutEnabledGuard, AiNativeReviewsEnabledGuard } from "./memory/memory.http";
import { AiNativeReadoutController } from "./memory/readout.controller";
import { AiNativeReviewsController } from "./memory/reviews.controller";
import { AiNativeProfileMemoryController } from "./profile/profile.controller";
// S7-B2 (ANX-07): context v1 (packs, task tool subsets, compaction, cache hints, prefix diagnostics), S7-9, usage context, capsules S7-7 / S7-8.
import { AiNativeContextRepository } from "./context/context.repository";
import { AI_NATIVE_CONTEXT_STORE } from "./context/context.store";
import { AI_NATIVE_CONTEXT_PLANNER, AiNativeContextPlanner } from "./context/context-planner";
import { AiNativeContextService } from "./context/context.service";
import { AiNativeContextController } from "./context/context.controller";
import { AI_NATIVE_CAPSULES_STORE, AiNativeCapsulesRepository } from "./capsules/capsules.repository";
import { AiNativeCapsulesService } from "./capsules/capsules.service";
import { AiNativeCapsulesController, AiNativeCapsulesEnabledGuard } from "./capsules/capsules.controller";
// S8-B1 (ANX-08): validating boundary, adapter seam, capability read, binding + actor context, egress + consent, provider axis, S8-1…S8-5.
import { AiNativeActorContextService } from "./provider/actor-context";
import { AI_NATIVE_PROVIDER_ADAPTERS } from "./bridge/provider/adapter.module";
import { AiNativeCapabilityService } from "./provider/capability.service";
import { AiNativeProviderGateway } from "./provider/gateway-hooks";
import { AiNativeProviderAxisService } from "./provider/provider.axis";
import { AiNativeProviderController, AiNativeProviderEnabledGuard } from "./provider/provider.controller";
import { AiNativeProviderRepository } from "./provider/provider.repository";
import { AiNativeProviderService } from "./provider/provider.service";
import {
  AI_NATIVE_ACTOR_CONTEXT,
  AI_NATIVE_PROVIDER_ADAPTER,
  AI_NATIVE_PROVIDER_AXIS,
  AI_NATIVE_PROVIDER_GATEWAY,
  AI_NATIVE_PROVIDER_STORE,
} from "./provider/provider.tokens";
import { ValidatingBridge } from "./provider/validating-bridge";
// S12 P3 (A2 §12.1, §12.5): the configured provider test adapter and the adapter-slot selection.
import { AI_NATIVE_PROVIDER_TEST_ADAPTER, AI_NATIVE_PROVIDER_TEST_ADAPTER_PROVIDERS, providerAdapterFor } from "./provider-test-adapter";
import { AI_NATIVE_MATERIALIZER_PROVIDERS } from "./provider/materialize"; // S8-B2 (DX-244): AI_NATIVE_CONTEXT_MATERIALIZER
// S8-D1 (ANX-08): usage facts, pricing snapshot port, usage v2 read model, S8-6.
import { AI_NATIVE_PRICING_SNAPSHOT_PROVIDER } from "./usage/pricing";
import { AiNativeUsageController, AiNativeUsageV2EnabledGuard } from "./usage/usage.controller";
import { AiNativeUsageV2Service } from "./usage/usage-v2.service";
import { AI_NATIVE_USAGE_V2 } from "./usage/usage-v2.tokens";
// S10-B1 (BR-40, BR-43, BR-68, BR-78): attempt / command announcers, the task STOP hook, the view-context selection route and reader.
import { AiNativeAnalysisEvents } from "./analysis/analysis.events";
import { AI_NATIVE_TASK_STOP_HOOK } from "./analysis/analysis.ports";
import { AiNativeExperimentEvents } from "./experiments/experiments.events";
import { AiNativeContextV1EnabledGuard, AiNativeViewSelectionController } from "./experiments/view-selection.controller";
import { AI_NATIVE_VIEW_SELECTION_READER, AiNativeViewSelectionService } from "./experiments/view-selection.service";
// S11-B5 (BR-76): the batch continuation service (its route sits on the route 12 controller).
import { AiNativeBatchContinuationService } from "./experiments/dispatch/continuation.service";
// S11-B1 (BR-115): the drafts port of an ANALYSIS origin, over the S3 analysis read.
import { analysisLookupOver } from "./drafts/analysis-origin";
import { AI_NATIVE_DRAFT_ANALYSIS_LOOKUP } from "./drafts/drafts.ports";
// S11-B4 (BR-85, BR-112, BR-83): research branches, evaluation scopes (the cutoff reader of the analysis service), capsule import.
import { AiNativeBranchesController, AiNativeBranchesEnabledGuard, AiNativeEvaluationScopeController } from "./branches/branches.controller";
import { AiNativeBranchesService } from "./branches/branches.service";
import { AiNativeCapsuleImportEnabledGuard, AiNativeCapsuleImportsController } from "./capsules/capsules.controller";
import { AI_NATIVE_EVALUATION_SCOPE } from "./context/cutoff";
// S11-C3 (BR-108): the in-process operations metrics registry (the services observe into the same process instance).
import { AI_NATIVE_OPS_METRICS, AiNativeOpsMetrics } from "./metrics/ops-metrics";
// S11-E1 (C1, C3 leftovers): the evidence cache binding and the scope-only metrics read.
import { evidenceReaderFor } from "./context/evidence-cache-reader";
import { AiNativeOpsMetricsController } from "./metrics/ops-metrics.controller";
import { AiNativeOpsMetricsReadService } from "./metrics/ops-metrics.read";
import { AiNativeWorkerFleetReadService } from "./metrics/worker-fleet.read"; // A4-D
import { WorkspacesRepository } from "../repos/workspaces";
// S11-F1 (01 Edit brief, 05 Compare with baseline, Context level): the brief routes, the baseline comparability read, the effort plan reader.
import { AiNativeBriefController } from "./briefs/briefs.controller";
import { AiNativeBriefsService } from "./briefs/briefs.service";
// S12-P2B (A2 §13.7): server-side user preferences (per user, never a grant).
import { AiNativePreferencesController } from "./preferences/preferences.controller";
import { AiNativePreferencesService } from "./preferences/preferences.service";
import { AI_NATIVE_BUDGET_PREFERENCES } from "./analysis/effective-budget"; // A3-E
import { AI_NATIVE_PREFERENCES_STORE, AiNativePreferencesRepository } from "./preferences/preferences.store";
import { AiNativeBaselineComparabilityController } from "./memory/baseline.controller";
import { AiNativeBaselineComparabilityService } from "./memory/baseline.service";
import { AI_NATIVE_EFFORT_PLAN, AiNativeEffortPlanReader } from "./context/effort-level";
// S12-P2A (QF-04-14, QF-00-07): the durable batch continuation runner (store, actor resolver, service, status read) and the Loop Map summary.
import { AiNativeBatchRunnerService } from "./experiments/dispatch/batch-runner.service";
import { AI_NATIVE_RUNNER_ACTOR_RESOLVER, PortalUserRunnerActorResolver } from "./experiments/dispatch/runner-actor";
import { AI_NATIVE_AUTHORITY_FACTS, PortalAuthorityFactsReader } from "./authority/session-authority"; // A3-E
import { AiNativeBatchRunnerController } from "./experiments/dispatch/runner.controller";
import { AiNativeBatchRunnerRepository } from "./experiments/dispatch/runner.repository";
import { AI_NATIVE_BATCH_RUNNER_STORE } from "./experiments/dispatch/runner.store";
import { AiNativeLoopSummaryController } from "./loop/loop-summary.controller";
import { AiNativeLoopSummaryService } from "./loop/loop-summary.service";
import { AiNativeRuntimeSwitch } from "./runtime-switch";
// A3-G (B4, B1): the shell's availability read and the Run Library's run origins.
import { AiNativeAvailabilityController } from "./loop/availability.controller";
import { AiNativeRunOriginsController } from "./loop/run-origins.controller";
import { AiNativeRunOriginsService } from "./loop/run-origins.service";

export const AI_NATIVE_CONTROLLERS: Type<unknown>[] = [AiNativeSessionController, AiNativeProfileController,
  // S3-B1 controllers below this line.
  AiNativeAnalysisController, AiNativeAnalysisIngressController,
  // S4-B1 controllers below this line (S4-B2 appends after it).
  AiNativeDraftsController,
  // S4-B2 controllers (routes 12–19).
  AiNativePreviewController, AiNativeAuthoringController,
  // S5-B1 controllers (routes 1–5, route 6 behind the dispatch flag); S5-B2 appends routes 7–9 after it.
  AiNativeExperimentsController, AiNativeExperimentApprovalsController,
  // S5-B2 controllers (routes 7–8; route 9 behind the dispatch flag).
  AiNativeCommandsController, AiNativeCommandDispatchController,
  // S6-B1 controllers (routes 10–11 behind the batch flag); S6-B2 appends routes 12–15 after it.
  AiNativeExperimentBatchController,
  // S6-B2 controllers (route 12 behind the dispatch + batch flags, 13–14 behind the batch flag, 15 behind the cancel flag).
  AiNativeExperimentDispatchRemainingController, AiNativeExperimentControlsController, AiNativeCommandRunCancelController,
  // S7-B1 controllers (S7-1, S7-2 behind the reviews flag; S7-3 and S7-4…S7-6 (profile controller file) behind the readout flag).
  AiNativeReviewsController, AiNativeReadoutController, AiNativeProfileMemoryController,
  // S7-B2 controllers (S7-9 behind the module gate only; S7-7, S7-8 behind the capsules + readout flags).
  AiNativeContextController, AiNativeCapsulesController,
  // S8-B1 controllers (S8-1…S8-5 behind the provider flag).
  AiNativeProviderController,
  // S8-D1 controllers (S8-6 behind the usage v2 flag).
  AiNativeUsageController,
  // S10-B1 controllers (the view-context selection behind the context v1 flag).
  AiNativeViewSelectionController,
  // S11-B4 controllers (branches behind the branches + context v1 flags, the evaluation scope behind context v1, capsule import behind its flag).
  AiNativeBranchesController, AiNativeEvaluationScopeController, AiNativeCapsuleImportsController,
  // S11-E1 controllers (the scope-only ops metrics read behind the module gate; values for the existing ADMIN role only).
  AiNativeOpsMetricsController,
  // S11-F1 controllers (the session brief behind context v1; the baseline comparability read behind the readout flag).
  AiNativeBriefController, AiNativeBaselineComparabilityController,
  // S12-P2A controllers (the runner status behind the route 12 flags; the Loop Map summary behind the module gate).
  AiNativeBatchRunnerController, AiNativeLoopSummaryController,
  // S12-P2B controllers (the actor's own preferences behind the module gate).
  AiNativePreferencesController,
  // A3-G controllers (availability behind the session only, it reports the module gate; run origins behind the experiments gate).
  AiNativeAvailabilityController, AiNativeRunOriginsController];

export const AI_NATIVE_PROVIDERS: Provider[] = [
  ...AI_NATIVE_PROVIDER_ADAPTERS,
  AiNativeEnabledGuard,
  /* S12-P10 (F12, DX-344): the no-restart off switch the gate, the background passes and the event streams read. */
  AiNativeRuntimeSwitch,
  AiNativeClock,
  AiNativeEventsFanout,
  AiNativeSessionRepository,
  { provide: AI_NATIVE_STORE, useExisting: AiNativeSessionRepository },
  {
    provide: AI_NATIVE_BRIDGE,
    useFactory: (config: ControlApiConfig, /* S8-B1 (DX-234) */ adapter: AgentBridgePort | null = null,
      /* S12 P3 (A2 §12.5) */ testAdapter: AgentBridgePort | null = null): AgentBridgePort =>
      providerBridge(config, providerAdapterFor(config, adapter, testAdapter), // S8-B1 (DX-235): flag off → the S7 binding object itself
        config.FEATURE_AI_NATIVE === "true" && config.FEATURE_AI_NATIVE_FIXTURE_BRIDGE === "true"
          ? new FixtureBridge()
          : new UnavailableBridge()),
    inject: [CONTROL_API_CONFIG, { token: AI_NATIVE_PROVIDER_ADAPTER, optional: true }, { token: AI_NATIVE_PROVIDER_TEST_ADAPTER, optional: true } /* S12 P3 */],
  },
  ...AI_NATIVE_PROVIDER_TEST_ADAPTER_PROVIDERS, // S12 P3 (A2 §12.1): the scripted test adapter, bound only in AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER.
  /* F2-07: ANX-01 resolves no pin against Research; a real resolver replaces this binding.
     S9-F12 (BR-29, F5-29, Q-10): FEATURE_AI_NATIVE_READOUT on → the reader-backed ReaderRefAccess (scope-only readers, no PortalUser);
     off → AdmitAllRefAccess, the S8 binding byte for byte (DX-271). */
  ReaderRefAccess,
  {
    provide: AI_NATIVE_REF_ACCESS,
    useFactory: (config: ControlApiConfig, readers: ReaderRefAccess): AiNativeRefAccess => refAccessFor(config, readers),
    inject: [CONTROL_API_CONFIG, ReaderRefAccess],
  },
  ResearchEvidenceReader,
  {
    provide: AI_NATIVE_EVIDENCE_READER,
    // S11-E1 (C1 leftover): FEATURE_AI_NATIVE_CONTEXT_V1 on → the REAL reader behind the evidence cache; off → the S10 binding exactly.
    useFactory: (config: ControlApiConfig, research: ResearchEvidenceReader, workspaces: WorkspacesRepository): AiNativeEvidenceReader =>
      evidenceReaderFor(config, research, workspaces),
    inject: [CONTROL_API_CONFIG, ResearchEvidenceReader, WorkspacesRepository],
  },
  // S2-B1 readers (V11 §12 groups 1-6): REAL class registered, token bound to REAL or FIXTURE by the flag.
  ...fixtureOrReal(AI_NATIVE_ALPHA_READER, ResearchAlphaReader, () => new FixtureAlphaReader()),
  ...fixtureOrReal(AI_NATIVE_CAPABILITIES_READER, ResearchCapabilitiesReader, () => new FixtureCapabilitiesReader()),
  ...fixtureOrReal(AI_NATIVE_RUN_SPEC_READER, ResearchRunSpecReader, () => new FixtureRunSpecReader()),
  ...fixtureOrReal(AI_NATIVE_RUN_LIBRARY_READER, ResearchRunLibraryReader, () => new FixtureRunLibraryReader()),
  ...fixtureOrReal(AI_NATIVE_EVIDENCE_BUNDLE_READER, ResearchEvidenceBundleReader, () => new FixtureEvidenceBundleReader()),
  ...fixtureOrReal(AI_NATIVE_SPLIT_READER, ResearchSplitReader, () => new FixtureSplitReader()),
  // S2-B2 readers below this line.
  ...fixtureOrReal(AI_NATIVE_SEARCH_READER, ResearchSearchReader, () => new FixtureSearchReader()),
  ...fixtureOrReal(AI_NATIVE_FREEZE_READER, ResearchFreezeReader, () => new FixtureFreezeReader()),
  ...fixtureOrReal(AI_NATIVE_REPLAY_READER, ResearchReplayReader, () => new FixtureReplayReader()),
  ...fixtureOrReal(AI_NATIVE_SERIES_READER, ResearchSeriesReader, () => new FixtureSeriesReader()),
  ...fixtureOrReal(AI_NATIVE_COMPARE_READER, ResearchCompareReader, () => new FixtureCompareReader()),
  ...fixtureOrReal(AI_NATIVE_LINEAGE_READER, ResearchLineageReader, () => new FixtureLineageReader()),
  ...fixtureOrReal(AI_NATIVE_REPORT_READER, ResearchReportReader, () => new FixtureReportReader()),
  ...fixtureOrReal(AI_NATIVE_RELEASE_CANDIDATE_READER, ResearchReleaseCandidateReader, () => new FixtureReleaseCandidateReader()),
  // S10-C1 (BR-27): CONSOLE / SPARKLINE of a pinned run; every BR-27 read answers only with FEATURE_AI_NATIVE_CONTEXT_V1 on.
  ...fixtureOrReal(AI_NATIVE_RUN_PROGRESS_READER, ResearchRunProgressReader, () => new FixtureRunProgressReader()),
  // A3 U-R3 (BR-11): registered source bytes of a version (agent tool and the 02 / 03 read-only editor route).
  ...fixtureOrReal(AI_NATIVE_REGISTERED_SOURCE_READER, ResearchRegisteredSourceReader, () => new FixtureRegisteredSourceReader()),
  { provide: AI_NATIVE_READ_VIEWS_GATE, useFactory: (config: ControlApiConfig) => readViewsGateFor(config), inject: [CONTROL_API_CONFIG] },
  // Lexical index (DX-71): REAL builds from the run library into migration 146; FIXTURE builds from two fixtures in memory only.
  ...fixtureOrReal(AI_NATIVE_LEXICAL_SOURCE, RunLibraryLexicalSource, () => new FixtureLexicalSource()),
  AiNativeLexicalIndexRepository,
  {
    provide: AI_NATIVE_LEXICAL_STORE,
    useFactory: (config: ControlApiConfig, repository: AiNativeLexicalIndexRepository): LexicalIndexStore =>
      config.FEATURE_AI_NATIVE_FIXTURE_EVIDENCE === "true" ? new AiNativeLexicalMemoryStore() : repository,
    inject: [CONTROL_API_CONFIG, AiNativeLexicalIndexRepository],
  },
  { provide: AI_NATIVE_LEXICAL_INDEX, useClass: AiNativeLexicalIndex },
  {
    provide: AI_NATIVE_TOOL_READERS,
    useFactory: (moduleRef: ModuleRef): ToolReaderResolver => moduleRefReaders(moduleRef),
    inject: [ModuleRef],
  },
  AiNativeToolExecutor,
  AgentGateway,
  AiNativeTurnWorker,
  // S11-K2 (A: 5.5): the question card expiry sweep (run by the turn worker's tick) and the gateway's provider-turn release.
  AiNativeInteractionExpiry,
  { provide: AI_NATIVE_TURN_RELEASE, useExisting: AgentGateway },
  AiNativeSessionService,
  AiNativeMessageService,
  // S2-B3 (DX-80, DX-81): profile store over migration 147; the exposure write hook lives in the gateway commit.
  AiNativeProfileRepository,
  { provide: AI_NATIVE_PROFILE_STORE, useExisting: AiNativeProfileRepository },
  AiNativeProfileService,
  AiNativeExposureService,
  // S3-B1 (DX-92…DX-97): analysis store over migration 148; venue bars and dataset metadata through sibling ports bound to
  // the providers the flat AppModule already registers (read-only use; research and execution code is not edited).
  AiNativeAnalysisEnabledGuard,
  AiNativeAnalysisRepository,
  { provide: AI_NATIVE_ANALYSIS_STORE, useExisting: AiNativeAnalysisRepository },
  { provide: AI_NATIVE_VENUE_CANDLES, useExisting: ExecutionMarketCandlesService },
  { provide: AI_NATIVE_DATASET_METADATA, useExisting: ResearchDatasetIndexClient },
  // A3 U-R5: bounded dataset bars (the approved HMD reader through the private portal-api adapter); the client is AI Native's own.
  ResearchDatasetBarsClient,
  { provide: AI_NATIVE_DATASET_BARS, useExisting: ResearchDatasetBarsClient },
  AiNativeAnalysisWakeup,
  AiNativeAnalysisIngestService,
  AiNativeAnalysisGovernor,
  AiNativeMarketContextService,
  /* DX-95: the job transport. The research scheduler's port is sealed to its subject, so nothing is shared with it; the
     LocalSubprocessRunner (dev / test cells, flag default false) is the only runner in this wave, otherwise create answers 503. */
  {
    provide: AI_NATIVE_ANALYSIS_TRANSPORT,
    useFactory: (config: ControlApiConfig, ingest: AiNativeAnalysisIngestService, store: AiNativeAnalysisStore): AiNativeAnalysisTransport =>
      // S4-B2 (DX-119): previews ride the same runner, so it is bound when analysis OR preview is on.
      config.FEATURE_AI_NATIVE === "true" && (config.FEATURE_AI_NATIVE_ANALYSIS === "true" || config.FEATURE_AI_NATIVE_PREVIEW === "true")
        && config.FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER === "true"
        ? new LocalSubprocessRunner(config, ingest)
        // S11-B3 (BR-36, DX-S11-B3-1): the file staging transport when an artifact root is shared; available only with a fresh worker heartbeat.
        : config.FEATURE_AI_NATIVE === "true" && (config.FEATURE_AI_NATIVE_ANALYSIS === "true" || config.FEATURE_AI_NATIVE_PREVIEW === "true")
          && config.AI_NATIVE_ARTIFACT_ROOT !== ""
          // A4-D (QA-07): with AI_NATIVE_WORKER_TAKEOVER the claim fence of migration 205 (two or more worker replicas).
          ? new FileStagingAnalysisTransport(config, ingest, Date.now, config.AI_NATIVE_WORKER_TAKEOVER === "true" ? new AiNativeWorkerFence(store) : null)
          : new UnavailableAnalysisTransport(),
    inject: [CONTROL_API_CONFIG, AiNativeAnalysisIngestService, AI_NATIVE_ANALYSIS_STORE],
  },
  AiNativeAnalysisService,
  { provide: AI_NATIVE_APPROVAL_HANDLER, useExisting: AiNativeAnalysisService },
  { provide: AI_NATIVE_COMPUTE_AXIS, useExisting: AiNativeAnalysisService },
  AiNativeAnalysisOutboxService,
  {
    provide: AI_NATIVE_ANALYSIS_TOOL_SERVICES,
    useFactory: (market: AiNativeMarketContextService, analyses: AiNativeAnalysisService): AiNativeAnalysisToolServices => ({ market, analyses }),
    inject: [AiNativeMarketContextService, AiNativeAnalysisService],
  },
  /* S4-B1 (DX-111…DX-118, DX-126): drafts store over migration 149; the registration / validation / preview lookups are
     S4-B2 ports (AI_NATIVE_DRAFT_REGISTRATION_LOOKUP, AI_NATIVE_DRAFT_VALIDATION_LOOKUP, AI_NATIVE_DRAFT_PREVIEW_AXIS),
     unbound here: "not registered", NOT_CHECKED, no preview axis until S4-B2 binds them. */
  AiNativeDraftsEnabledGuard,
  AiNativeDraftsRepository,
  { provide: AI_NATIVE_DRAFTS_STORE, useExisting: AiNativeDraftsRepository },
  AiNativeDraftTemplates,
  AiNativeDraftsService,
  AiNativeProposalsService,
  { provide: AI_NATIVE_DRAFT_AXIS, useExisting: AiNativeDraftsService },
  {
    provide: AI_NATIVE_DRAFT_TOOL_SERVICES,
    useFactory: (drafts: AiNativeDraftsService, proposals: AiNativeProposalsService): AiNativeDraftToolServices => ({ drafts, proposals }),
    inject: [AiNativeDraftsService, AiNativeProposalsService],
  },
  // S4-B2 providers below this line.
  /* S4-B2 (DX-119…DX-129): authoring store over migration 150 (reusing the analysis / drafts statement builders in one
     transaction); the preview job builder for the shared dispatcher; the three S4-B1 lookup ports; and the draft axis
     re-bound to the authoring wrapper (a later provider of the same token wins in the flat AppModule, DX-S4-B2-1). */
  AiNativePreviewEnabledGuard,
  AiNativeAuthoringEnabledGuard,
  AiNativeAuthoringRepository,
  { provide: AI_NATIVE_AUTHORING_STORE, useExisting: AiNativeAuthoringRepository },
  AiNativeAuthoringInvalidation,
  AiNativePreviewService,
  AiNativePreviewJobs,
  { provide: AI_NATIVE_PREVIEW_JOB_BUILDER, useExisting: AiNativePreviewJobs },
  AiNativeValidationService,
  AiNativeRegistrationService,
  AiNativeSourcesService,
  { provide: AI_NATIVE_DRAFT_REGISTRATION_LOOKUP, useExisting: AiNativeRegistrationService },
  { provide: AI_NATIVE_DRAFT_VALIDATION_LOOKUP, useExisting: AiNativeValidationService },
  { provide: AI_NATIVE_DRAFT_PREVIEW_AXIS, useExisting: AiNativePreviewService },
  AiNativeAuthoringAxis,
  { provide: AI_NATIVE_DRAFT_AXIS, useExisting: AiNativeAuthoringAxis },
  {
    provide: AI_NATIVE_AUTHORING_TOOL_SERVICES,
    useFactory: (previews: AiNativePreviewService, validations: AiNativeValidationService): AiNativeAuthoringToolServices => ({ previews, validations }),
    inject: [AiNativePreviewService, AiNativeValidationService],
  },
  // S5-B1 providers below this line (S5-B2 appends after it).
  /* S5-B1 (DX-140…DX-157): experiments store over migration 151; the compile service (upstream reads, scope-only or on
     the request's PortalUser); the experiments service; the default dispatcher `NotStartedDispatcher` that leaves every
     command READY (S5-B2 re-binds `AI_NATIVE_DISPATCHER` below; a later provider of the same token wins in the flat
     AppModule); the experiment axis for the snapshot; and the tool services of experiments.prepare / experiments.read. */
  AiNativeExperimentsEnabledGuard,
  AiNativeDispatchEnabledGuard,
  AiNativeExperimentsRepository,
  { provide: AI_NATIVE_EXPERIMENTS_STORE, useExisting: AiNativeExperimentsRepository },
  AiNativeExperimentCompileService,
  { provide: AI_NATIVE_DISPATCHER, useClass: NotStartedDispatcher },
  AiNativeExperimentsService,
  AiNativeFullVerificationService, // A3 W2D (A3 §7.1, §7.6)
  AiNativeExperimentAxis,
  { provide: AI_NATIVE_EXPERIMENT_AXIS, useExisting: AiNativeExperimentAxis },
  {
    provide: AI_NATIVE_EXPERIMENT_TOOL_SERVICES,
    useFactory: (experiments: AiNativeExperimentsService, sources: AiNativeExperimentCompileService): AiNativeExperimentToolServices => ({ experiments, sources }),
    inject: [AiNativeExperimentsService, AiNativeExperimentCompileService],
  },
  /* S5-B2 (DX-146…DX-150, DX-156; Q-02): the run authority port (REAL = in-process upstream services on the request's
     PortalUser; FIXTURE = canonical contracts fixtures behind FEATURE_AI_NATIVE_FIXTURE_RUNS), the command lookup that
     stays unavailable until BR-14, the synchronous dispatcher re-binding AI_NATIVE_DISPATCHER (this later provider of
     the token wins over B1's NotStartedDispatcher), the command read and the reconcile / retry-dispatch service. */
  RealRunAdmission,
  // S12-P2B (BR-64, BR-65): the Research setup route's own handler, called in process by the compile service (no copy).
  ResearchRouteRunSetupProducer,
  { provide: AI_NATIVE_RUN_SETUP_PRODUCER, useExisting: ResearchRouteRunSetupProducer },
  {
    provide: AI_NATIVE_RUN_ADMISSION,
    useFactory: (config: ControlApiConfig, real: RealRunAdmission): AiNativeRunAdmission =>
      config.FEATURE_AI_NATIVE_FIXTURE_RUNS === "true" ? new FixtureRunAdmission() : real,
    inject: [CONTROL_API_CONFIG, RealRunAdmission],
  },
  // A3 U-R1 (BR-14): the producer's intent lookup for the REAL runtime; FIXTURE keeps the unavailable lookup.
  RealCommandLookup,
  {
    provide: AI_NATIVE_RUN_COMMAND_LOOKUP,
    useFactory: (config: ControlApiConfig, real: RealCommandLookup): AiNativeRunCommandLookup =>
      config.FEATURE_AI_NATIVE_FIXTURE_RUNS === "true" ? new UnavailableCommandLookup() : real,
    inject: [CONTROL_API_CONFIG, RealCommandLookup],
  },
  AiNativeDispatcherService,
  { provide: AI_NATIVE_DISPATCHER, useExisting: AiNativeDispatcherService },
  AiNativeCommandReadService,
  AiNativeCommandsService,
  AiNativeIntentResolver, // A3 U-R1 (F36): the automatic lookup of a stranded intent (command read, pacing)
  /* S6-B1 (DX-172, DX-187): the batch flag guard and the default pacing port (always DEFER PACING_STATUS_NOT_READABLE,
     consulted only while FEATURE_AI_NATIVE_BATCH is on); S6-B2 re-binds AI_NATIVE_DISPATCH_PACING after this line. */
  AiNativeBatchEnabledGuard,
  { provide: AI_NATIVE_DISPATCH_PACING, useClass: UnavailablePacing },
  /* S6-B2 (DX-172…DX-180): the AI-side pacing re-binding AI_NATIVE_DISPATCH_PACING (this later provider of the token wins over
     B1's UnavailablePacing), route 12 Run the rest, route 13 controls, route 14 revoke and route 15 cancel run (its flag guard). */
  AiNativeDispatchPacingService,
  { provide: AI_NATIVE_DISPATCH_PACING, useExisting: AiNativeDispatchPacingService },
  AiNativeDispatchRemainingService,
  AiNativeExperimentControlsService,
  AiNativeApprovalRevokeService,
  AiNativeRunCancelService,
  AiNativeRunCancelEnabledGuard,
  /* S7-B1 (DX-199…DX-213): one composite memory unit of work, the scope-only finding check, the lineage service as the
     profile ancestry port, readout / reviews / proposals, the review axis and the memory tool services; the flag guards. */
  AiNativeMemoryRepository,
  { provide: AI_NATIVE_MEMORY_STORE, useExisting: AiNativeMemoryRepository },
  AiNativeEvidenceFindingCheck,
  { provide: AI_NATIVE_FINDING_CHECK, useExisting: AiNativeEvidenceFindingCheck },
  AiNativeLineageService,
  { provide: AI_NATIVE_PROFILE_ANCESTRY, useExisting: AiNativeLineageService },
  AiNativeReadoutService,
  AiNativeReviewsService,
  AiNativeMemoryProposalsService,
  AiNativeMemoryAxis,
  { provide: AI_NATIVE_MEMORY_AXIS, useExisting: AiNativeMemoryAxis },
  {
    provide: AI_NATIVE_MEMORY_TOOL_SERVICES,
    useFactory: (proposals: AiNativeMemoryProposalsService, readouts: AiNativeReadoutService, profiles: AiNativeProfileService): AiNativeMemoryToolServices =>
      ({ proposals, readouts, profiles }),
    inject: [AiNativeMemoryProposalsService, AiNativeReadoutService, AiNativeProfileService],
  },
  AiNativeReadoutEnabledGuard,
  AiNativeReviewsEnabledGuard,
  /* S7-B2 (DX-214…DX-220): the context unit of work, the v1 planner (taken optionally by the message service), the S7-9 / usage
     context reads, the capsule unit of work and service; the capsule flag guard. */
  AiNativeContextRepository,
  { provide: AI_NATIVE_CONTEXT_STORE, useExisting: AiNativeContextRepository },
  AiNativeContextPlanner,
  { provide: AI_NATIVE_CONTEXT_PLANNER, useExisting: AiNativeContextPlanner },
  AiNativeContextService,
  AiNativeCapsulesRepository,
  { provide: AI_NATIVE_CAPSULES_STORE, useExisting: AiNativeCapsulesRepository },
  AiNativeCapsulesService,
  AiNativeCapsulesEnabledGuard,
  /* S8-B1 (DX-233…DX-243): the provider store over migration 155, the scope-only actor context resolver, the capability read, the
     gateway hooks (taken optionally by the gateway), the snapshot axis (taken optionally by the session service), S8-1…S8-5 and the
     provider flag guard. Bobby's adapter registers AI_NATIVE_PROVIDER_ADAPTER with his own two-line hunk (provider.tokens.ts). */
  AiNativeProviderRepository,
  { provide: AI_NATIVE_PROVIDER_STORE, useExisting: AiNativeProviderRepository },
  AiNativeActorContextService,
  { provide: AI_NATIVE_ACTOR_CONTEXT, useExisting: AiNativeActorContextService },
  AiNativeCapabilityService,
  AiNativeProviderGateway,
  { provide: AI_NATIVE_PROVIDER_GATEWAY, useExisting: AiNativeProviderGateway },
  AiNativeProviderAxisService,
  { provide: AI_NATIVE_PROVIDER_AXIS, useExisting: AiNativeProviderAxisService },
  AiNativeProviderService,
  AiNativeProviderEnabledGuard,
  ...AI_NATIVE_MATERIALIZER_PROVIDERS, // S8-B2 (DX-244): the content materializer pull port; nothing in the module calls it.
  /* S8-D1 (DX-246…DX-248): the pricing snapshot read once at boot (absent → every cost UNKNOWN PRICING_NOT_CONFIGURED), the usage v2
     read model (taken optionally by the session service through AI_NATIVE_USAGE_V2), S8-6 and its flag guard. */
  AI_NATIVE_PRICING_SNAPSHOT_PROVIDER,
  AiNativeUsageV2Service,
  { provide: AI_NATIVE_USAGE_V2, useExisting: AiNativeUsageV2Service },
  AiNativeUsageV2EnabledGuard,
  /* S10-B1 (BR-40, BR-43, BR-68, BR-78): the analysis attempt announcer (taken optionally by the ingest), the task STOP hook (taken
     optionally by the message service), the command announcer (taken optionally by the dispatcher), the selection service and the
     snapshot's reader (taken optionally by the session service), and the context v1 flag guard. */
  AiNativeAnalysisEvents,
  { provide: AI_NATIVE_TASK_STOP_HOOK, useExisting: AiNativeAnalysisService },
  AiNativeExperimentEvents,
  AiNativeViewSelectionService,
  { provide: AI_NATIVE_VIEW_SELECTION_READER, useExisting: AiNativeViewSelectionService },
  AiNativeContextV1EnabledGuard,
  /* S11-B3 (F14-05, BR-80): the run status projection over migration 160; the command read stores and publishes it, pacing skips a live
     read for a stored terminal status. */
  AiNativeRunStatusRepository,
  { provide: AI_NATIVE_RUN_STATUS_STORE, useExisting: AiNativeRunStatusRepository },
  AiNativeRunStatusProjector,
  // S11-B5 (BR-76): START / STOP of the batch continuation (`POST experiments/{id}/continuation`, dispatch + batch flags).
  AiNativeBatchContinuationService,
  /* S11-B1 (BR-115): the analysis read a draft origin ANALYSIS resolves through (taken optionally by the drafts service; its own
     session-owner check and preview-row refusal apply). */
  {
    provide: AI_NATIVE_DRAFT_ANALYSIS_LOOKUP,
    useFactory: (analyses: AiNativeAnalysisService) => analysisLookupOver(analyses),
    inject: [AiNativeAnalysisService],
  },
  /* S11-B4 (BR-85, BR-112, BR-83): the branch / scope service (also the evaluation scope reader the analysis service takes optionally for
     the causal cutoff refusal) and the two flag guards. */
  AiNativeBranchesService,
  { provide: AI_NATIVE_EVALUATION_SCOPE, useExisting: AiNativeBranchesService },
  AiNativeBranchesEnabledGuard,
  AiNativeCapsuleImportEnabledGuard,
  // S11-C3 (BR-108): the process registry as an injectable value (a later read route or platform exporter reads `snapshot()`).
  { provide: AiNativeOpsMetrics, useValue: AI_NATIVE_OPS_METRICS },
  AiNativeOpsMetricsReadService, // S11-E1 (C3 leftover)
  AiNativeWorkerFleetReadService, // A4-D (QA-07): GET ops/workers
  // S11-F1: the session brief service, the baseline comparability read and the effort plan reader the snapshot takes optionally.
  AiNativeBriefsService,
  // S12-P2B: user preferences (the PostgreSQL store over migration 180).
  AiNativePreferencesRepository,
  { provide: AI_NATIVE_PREFERENCES_STORE, useExisting: AiNativePreferencesRepository },
  AiNativePreferencesService,
  // A3-E (A3 §11.3): the analysis service resolves every request against the person's saved budget (one effective budget).
  { provide: AI_NATIVE_BUDGET_PREFERENCES, useExisting: AiNativePreferencesService },
  AiNativeBaselineComparabilityService,
  AiNativeEffortPlanReader,
  { provide: AI_NATIVE_EFFORT_PLAN, useExisting: AiNativeEffortPlanReader },
  /* S12-P2A (QF-04-14): the durable batch continuation runner. Its store (migration 171), the read-only resolver of the START's person
     (`UsersRepository.findById`, never a fabricated user) and the service (starts its tick only when deployed; else NOT_DEPLOYED). */
  AiNativeBatchRunnerRepository,
  { provide: AI_NATIVE_BATCH_RUNNER_STORE, useExisting: AiNativeBatchRunnerRepository },
  PortalUserRunnerActorResolver,
  { provide: AI_NATIVE_RUNNER_ACTOR_RESOLVER, useExisting: PortalUserRunnerActorResolver },
  // A3-E (A3 §10.2): the Portal session / account facts the gateway and the runner re-check before new work.
  PortalAuthorityFactsReader,
  { provide: AI_NATIVE_AUTHORITY_FACTS, useExisting: PortalAuthorityFactsReader },
  AiNativeBatchRunnerService,
  // S12-P2A (QF-00-07): the Loop Map summary.
  AiNativeLoopSummaryService,
  // A3-G (B1): the run origins of a Run Library page.
  AiNativeRunOriginsService,
];

/**
 * S8-B1 (DX-234, DX-235, Q-03): the bridge the module binds. Provider flag
 * off → the S7 binding object itself (same instance). On → the validating
 * boundary around the adapter registered under `AI_NATIVE_PROVIDER_ADAPTER`
 * when `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` is on (none registered → the
 * UnavailableBridge, absence PROVIDER_ADAPTER_NOT_REGISTERED), else around
 * the S7 binding (FixtureBridge or UnavailableBridge).
 */
export function providerBridge(config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_PROVIDER" | "FEATURE_AI_NATIVE_PROVIDER_ADAPTER"
  | "FEATURE_AI_NATIVE_FIXTURE_BRIDGE" | "AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS">, adapter: AgentBridgePort | null, s7: AgentBridgePort): AgentBridgePort {
  if (config.FEATURE_AI_NATIVE !== "true" || config.FEATURE_AI_NATIVE_PROVIDER !== "true") return s7;
  if (config.FEATURE_AI_NATIVE_PROVIDER_ADAPTER === "true") {
    return new ValidatingBridge(adapter ?? new UnavailableBridge(), { timeoutMs: config.AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS, origin: adapter ? "ADAPTER" : "ADAPTER_NOT_REGISTERED" });
  }
  return new ValidatingBridge(s7, { timeoutMs: config.AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS, origin: s7 instanceof FixtureBridge ? "FIXTURE" : "UNAVAILABLE" });
}

/**
 * S2: register the REAL reader class and bind `token` to it, or to the
 * labelled fixture reader when `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` is "true"
 * (DX-72, DX-75).
 */
export function fixtureOrReal(token: symbol, real: Type<unknown>, fixture: () => unknown): Provider[] {
  return [
    real,
    {
      provide: token,
      useFactory: (config: ControlApiConfig, research: unknown): unknown =>
        config.FEATURE_AI_NATIVE_FIXTURE_EVIDENCE === "true" ? fixture() : research,
      inject: [CONTROL_API_CONFIG, real],
    },
  ];
}

/** S2: per-call reader lookup by token through Nest; a token nothing binds answers null. */
export function moduleRefReaders(moduleRef: Pick<ModuleRef, "get">): ToolReaderResolver {
  return {
    get<T>(token: symbol): T | null {
      try {
        return moduleRef.get<T>(token, { strict: false });
      } catch {
        return null;
      }
    },
  };
}
