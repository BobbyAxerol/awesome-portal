/**
 * S12 P3 · the agent action qualification cell (A2 §12): one in-process
 * control-api AI Native cell whose provider adapter slot is filled by
 * configuration (`AI_NATIVE_PROVIDER_ADAPTER_MODE`), exactly as
 * `ai-native.module.ts` fills it: `providerBridge(config,
 * providerAdapterFor(config, native, testAdapter), s7)`, i.e. the scripted
 * test adapter (or a native adapter) behind `ValidatingBridge` origin ADAPTER,
 * with the provider hooks (actor context binding, connection ref, capability
 * cache, egress verdicts) and the content materializer the adapter pulls.
 *
 * Real: the controllers (session + activity + usage, analysis + worker
 * ingress, drafts + proposals, experiments 1–15 + commands, reviews, provider
 * capabilities / consents), the guards (feature gates, the Portal
 * `SessionGuard`, CSRF, origin), the gateway, the tool executor, every
 * service and store (memory stores by default; with `database`, the
 * PostgreSQL repositories), the turn worker with the question expiry sweep,
 * the context v1 planner, the analysis runtime (LocalSubprocessRunner: the real
 * Python worker).
 *
 * Doubles, each labelled where a test relies on it: (a) identity — the guard's
 * `AuthService` / `WorkspacesRepository` lookups (a fresh PortalUser per
 * request); (b) model inference — the scripted test adapter (the only thing
 * replaced, A2 §12.1); (c) research reads — the FIXTURE readers of the module's
 * `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` binding (`PASS · fixture`); (d) run
 * authority — the S6 `BatchScriptedRunAuthority` (never QuantBT, never a
 * canonical run); (e) compile facts — `ScriptedCompileFacts` of the S11-C3 cell;
 * (f) review readiness — `ReviewReadyFixtureEvidence`; (g) Check candidate — off
 * (A3-W3B: `authoring.read_validation` fails typed; previews are real).
 *
 * What it never does: open a socket or a listener (Fastify `inject` only),
 * reach a network, read a secret, or let the adapter touch a store.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

import type { DynamicModule, Provider, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import fastifyCookie from "@fastify/cookie";
import type { Pool } from "pg";

import { sha256 } from "../src/auth/argon";
import { AuthService } from "../src/auth/auth.service";
import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import { HttpErrorFilter } from "../src/http-error.filter";
import { WorkspacesRepository } from "../src/repos/workspaces";
import { CONTROL_API_CONFIG } from "../src/tokens";
import { providerBridge } from "../src/ai-native/ai-native.module";
import { AiNativeAnalysisIngressController } from "../src/ai-native/analysis/analysis-ingress.controller";
import { AiNativeAnalysisController } from "../src/ai-native/analysis/analysis.controller";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore, type AiNativeAnalysisStore } from "../src/ai-native/analysis/analysis.store";
import { AI_NATIVE_ANALYSIS_TOOL_SERVICES } from "../src/ai-native/analysis/analysis.tools";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { LocalSubprocessRunner } from "../src/ai-native/analysis/local-runner";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativePreviewController } from "../src/ai-native/authoring/authoring.controller";
import { AiNativeAuthoringRepository } from "../src/ai-native/authoring/authoring.repository";
import { AiNativeAuthoringMemoryStore, type AiNativeAuthoringStore } from "../src/ai-native/authoring/authoring.store";
import { AI_NATIVE_AUTHORING_TOOL_SERVICES } from "../src/ai-native/authoring/authoring.tools";
import { AiNativePreviewJobs } from "../src/ai-native/authoring/preview.jobs";
import { AiNativePreviewService } from "../src/ai-native/authoring/preview.service";
import type { AgentBridgePort } from "../src/ai-native/bridge/contract";
import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import type { AiNativeContextStore } from "../src/ai-native/context/context.store";
import { FixtureEvidenceReader } from "../src/ai-native/context/evidence-reader";
import { AI_NATIVE_ALPHA_READER, FixtureAlphaReader } from "../src/ai-native/context/readers/alpha";
import { AI_NATIVE_CAPABILITIES_READER, FixtureCapabilitiesReader } from "../src/ai-native/context/readers/capabilities";
import { AI_NATIVE_COMPARE_READER, AI_NATIVE_LINEAGE_READER, FixtureCompareReader, FixtureLineageReader } from "../src/ai-native/context/readers/compare-lineage";
import { AI_NATIVE_EVIDENCE_BUNDLE_READER, FixtureEvidenceBundleReader } from "../src/ai-native/context/readers/evidence";
import { AI_NATIVE_FREEZE_READER, FixtureFreezeReader } from "../src/ai-native/context/readers/freeze";
import { AI_NATIVE_LEXICAL_INDEX, AiNativeLexicalIndex, AiNativeLexicalMemoryStore, FixtureLexicalSource } from "../src/ai-native/context/readers/lexical-index";
import { AI_NATIVE_REPLAY_READER, FixtureReplayReader } from "../src/ai-native/context/readers/replay";
import { AI_NATIVE_RELEASE_CANDIDATE_READER, AI_NATIVE_REPORT_READER, FixtureReleaseCandidateReader, FixtureReportReader } from "../src/ai-native/context/readers/reports";
import { AI_NATIVE_RUN_LIBRARY_READER, FixtureRunLibraryReader } from "../src/ai-native/context/readers/run-library";
import { AI_NATIVE_RUN_PROGRESS_READER, FixtureRunProgressReader } from "../src/ai-native/context/readers/run-progress";
import { AI_NATIVE_RUN_SPEC_READER, FixtureRunSpecReader } from "../src/ai-native/context/readers/run-spec";
import { AI_NATIVE_SEARCH_READER, FixtureSearchReader } from "../src/ai-native/context/readers/search";
import { AI_NATIVE_SERIES_READER, FixtureSeriesReader } from "../src/ai-native/context/readers/series";
import { AI_NATIVE_SPLIT_READER, FixtureSplitReader } from "../src/ai-native/context/readers/split";
import { analysisLookupOver } from "../src/ai-native/drafts/analysis-origin";
import { AiNativeDraftsController } from "../src/ai-native/drafts/drafts.controller";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import type { AiNativeDraftsStore } from "../src/ai-native/drafts/drafts.store";
import { AI_NATIVE_DRAFT_TOOL_SERVICES } from "../src/ai-native/drafts/drafts.tools";
import { AiNativeProposalsService } from "../src/ai-native/drafts/proposals.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import {
  AiNativeCommandRunCancelController,
  AiNativeExperimentControlsController,
  AiNativeExperimentDispatchRemainingController,
} from "../src/ai-native/experiments/dispatch/batch.controller";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeCommandDispatchController, AiNativeCommandsController } from "../src/ai-native/experiments/dispatch/commands.controller";
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeExperimentControlsService } from "../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { AiNativeRunCancelService } from "../src/ai-native/experiments/dispatch/run-cancel.service";
import { UnavailableCommandLookup } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AiNativeExperimentAxis } from "../src/ai-native/experiments/experiments.axis";
import { AiNativeExperimentApprovalsController, AiNativeExperimentBatchController, AiNativeExperimentsController } from "../src/ai-native/experiments/experiments.controller";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService } from "../src/ai-native/experiments/experiments.service";
import type { AiNativeExperimentsStore } from "../src/ai-native/experiments/experiments.store";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES } from "../src/ai-native/experiments/experiments.tools";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeInteractionExpiry } from "../src/ai-native/gateway/interaction-expiry";
import { AI_NATIVE_READ_VIEWS_GATE, readViewsGateFor } from "../src/ai-native/gateway/read-gate";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMemoryTablesMemoryStore } from "../src/ai-native/memory/memory.memory-store";
import { AiNativeEvidenceFindingCheck } from "../src/ai-native/memory/memory.ports";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import type { AiNativeMemoryStore as AiNativeMemoryTablesStore } from "../src/ai-native/memory/memory.store";
import { AI_NATIVE_MEMORY_TOOL_SERVICES } from "../src/ai-native/memory/memory.tools";
import { AiNativeMemoryProposalsService } from "../src/ai-native/memory/proposals.service";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";
import { AiNativeReviewsController } from "../src/ai-native/memory/reviews.controller";
import { AiNativeReviewsService } from "../src/ai-native/memory/reviews.service";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import { ReviewReadyFixtureEvidence } from "../src/ai-native/provider/conformance/scenarios";
import { AiNativeProviderGateway } from "../src/ai-native/provider/gateway-hooks";
import { AiNativeContextMaterializerService } from "../src/ai-native/provider/materialize/materializer.service";
import { AiNativeProviderAxisService } from "../src/ai-native/provider/provider.axis";
import { AiNativeProviderController } from "../src/ai-native/provider/provider.controller";
import { AiNativeProviderMemoryStore } from "../src/ai-native/provider/provider.memory-store";
import { AiNativeProviderRepository } from "../src/ai-native/provider/provider.repository";
import { AiNativeProviderService } from "../src/ai-native/provider/provider.service";
import { AiNativeSessionController } from "../src/ai-native/session.controller";
import type { AiNativeContextRef, AiNativeEvent } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AiNativeStore } from "../src/ai-native/session.store";
import { AiNativeUsageV2Service } from "../src/ai-native/usage/usage-v2.service";
import { createScriptedTestAdapter, providerAdapterFor, ScriptedTestAdapter, TEST_ADAPTER_SCENARIOS, type ScriptedTestAdapterOptions } from "../src/ai-native/provider-test-adapter";
import { BatchScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { CELL_ALPHA, ScriptedCompileFacts } from "./ai-native-journeys/cell";
import { testConfig } from "./harness";

export const P3_BASE = "/api/v1/quantbt/ai-native";
export const P3_ORIGIN = "https://portal.primusspark.com";
export { CELL_ALPHA };

export interface P3Actor {
  userId: string;
  workspaceId: string;
  sessionId: string;
  token: string;
  csrf: string;
}

export function p3Actor(tag: string, workspaceId: string): P3Actor {
  return { userId: `usr_${tag}`, workspaceId, sessionId: `ps_${tag}`, token: `tok-${tag}-${randomBytes(6).toString("hex")}`, csrf: `csrf-${tag}-${randomBytes(6).toString("hex")}` };
}

/** The guard's identity lookups (double (a)): token → session row, a fresh PortalUser per request, membership from the cell. */
class IdentityDouble {
  private readonly byToken = new Map<string, P3Actor>();
  private readonly byUser = new Map<string, P3Actor>();
  constructor(actors: readonly P3Actor[], private readonly members: (workspaceId: string, userId: string) => Promise<boolean>) {
    for (const actor of actors) {
      this.byToken.set(actor.token, actor);
      this.byUser.set(actor.userId, actor);
    }
  }

  authService(): unknown {
    return {
      sessionFromToken: async (token: string | undefined) => {
        const actor = token ? this.byToken.get(token) : undefined;
        if (!actor) return null;
        return {
          sessionId: actor.sessionId, userId: actor.userId, state: "ACTIVE" as const, sessionVersion: 1, csrfSecretHash: sha256(actor.csrf),
          authenticationTime: new Date(), idleExpiresAt: new Date(Date.now() + 3_600_000), absoluteExpiresAt: new Date(Date.now() + 3_600_000),
        };
      },
      users: {
        findById: async (userId: string): Promise<PortalUser | null> => {
          const actor = this.byUser.get(userId);
          if (!actor) return null;
          return {
            userId: actor.userId, username: actor.userId, displayName: actor.userId, role: "ADMIN", status: "ACTIVE", mustChangePassword: false,
            failedLoginCount: 0, lockedUntil: null, sessionVersion: 1, createdAt: new Date(0), updatedAt: new Date(0), disabledAt: null, accountRevision: 1, archivedAt: null,
          } as unknown as PortalUser;
        },
      },
      sessions: { isActiveLease: async () => true },
    };
  }

  workspaces(): unknown {
    return {
      ensurePersonal: async (userId: string) => this.byUser.get(userId)!.workspaceId,
      personalWorkspace: async (userId: string) => ({ workspaceId: this.byUser.get(userId)!.workspaceId }),
      canReadExecution: async () => false,
      isMember: (workspaceId: string, userId: string) => this.members(workspaceId, userId),
    };
  }
}

/** The core set of A2 §6.2 plus the TEST_ONLY lanes the qualification needs (fixture evidence for the research reads, the local runner). */
export const P3_FLAGS: Readonly<Record<string, string>> = Object.freeze({
  FEATURE_AI_NATIVE: "true",
  FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false",
  FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true",
  FEATURE_AI_NATIVE_ANALYSIS: "true",
  FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER: "true",
  FEATURE_AI_NATIVE_DRAFTS: "true",
  FEATURE_AI_NATIVE_EXPERIMENTS: "true",
  FEATURE_AI_NATIVE_DISPATCH: "true",
  FEATURE_AI_NATIVE_BATCH: "true",
  FEATURE_AI_NATIVE_READOUT: "true",
  FEATURE_AI_NATIVE_REVIEWS: "true",
  FEATURE_AI_NATIVE_CONTEXT_V1: "true",
  FEATURE_AI_NATIVE_PROVIDER: "true",
  FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true",
  FEATURE_AI_NATIVE_USAGE_V2: "true",
  AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER",
  AI_NATIVE_EGRESS_POLICY: "",
  // The dispatch gate's research flags, as the S11-C3 journeys set them: the run authority behind them is the S6 scripted double (d).
  FEATURE_RESEARCH_RUN_PRODUCER: "true",
  FEATURE_RESEARCH_IMPORTED_EXECUTION: "true",
  FEATURE_RESEARCH_PROGRESS: "true",
  FEATURE_RESEARCH_RETAINED_ARTIFACTS: "true",
  FEATURE_RESEARCH_EVIDENCE: "true",
});

export interface P3CellOptions {
  actors: P3Actor[];
  /** Config overrides on top of P3_FLAGS (strings, as the environment gives them). */
  flags?: Record<string, string>;
  /** A native adapter registered under AI_NATIVE_PROVIDER_ADAPTER (the provider-kit switch smoke). */
  native?: AgentBridgePort | null;
  /** Test hooks of the scripted adapter (select / onMarker / capabilities); never the module's. */
  hooks?: Pick<ScriptedTestAdapterOptions, "select" | "onMarker" | "capabilities">;
  /** The PostgreSQL store family (disposable, migrated database). Absent → memory stores. */
  database?: Pool;
  /** The cell's clock (default: a wall clock tests can move forward with `advance`). */
  clock?: P3Clock;
}

/** Wall time plus an offset a test moves forward (approval / question TTLs) — every service of the cell reads it. */
export class P3Clock extends AiNativeClock {
  offset = 0;
  override now(): number {
    return Date.now() + this.offset;
  }
  advance(ms: number): void {
    this.offset += ms;
  }
}

export type P3Cell = Awaited<ReturnType<typeof bootP3Cell>>;

async function seedActors(database: Pool, actors: readonly P3Actor[]): Promise<void> {
  for (const actor of actors) {
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, 'USER', 'ACTIVE', false) ON CONFLICT DO NOTHING`, [actor.userId]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2) ON CONFLICT DO NOTHING", [actor.workspaceId, actor.userId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER') ON CONFLICT DO NOTHING", [actor.workspaceId, actor.userId]);
  }
}

export async function bootP3Cell(options: P3CellOptions) {
  const artifactRoot = mkdtempSync(join(tmpdir(), "ai-native-s12-p3-"));
  const config: ControlApiConfig = testConfig({
    ...P3_FLAGS,
    AI_NATIVE_ARTIFACT_ROOT: artifactRoot,
    AI_NATIVE_ANALYSIS_WORKER_DIR: resolve(__dirname, "../../portal/backend/src/portal_api/ai_native"),
    AI_NATIVE_DISPATCH_TIMEOUT_MS: "5000",
    ...(options.flags ?? {}),
  });
  const clock = options.clock ?? new P3Clock();
  const fanout = new AiNativeEventsFanout();
  const pg = options.database ?? null;

  // Stores: memory (default) or the repositories on a disposable database.
  const sessionStore = new AiNativeMemoryStore();
  const analysisStore = new AiNativeAnalysisMemoryStore();
  const draftsStore = new AiNativeDraftsMemoryStore();
  const experimentsStore = new AiNativeExperimentsMemoryStore();
  const profilesStore = new AiNativeProfileMemoryStore();
  const memberships = new Set(options.actors.map((actor) => `${actor.workspaceId}\u0000${actor.userId}`));
  if (pg) {
    await seedActors(pg, options.actors);
  } else {
    for (const actor of options.actors) {
      for (const member of [sessionStore, analysisStore, draftsStore, experimentsStore, profilesStore]) member.addMember(actor.workspaceId, actor.userId);
    }
  }
  const sessionPort: AiNativeStore = pg ? new AiNativeSessionRepository(pg) : sessionStore;
  const analysisPort: AiNativeAnalysisStore = pg ? new AiNativeAnalysisRepository(pg) : analysisStore;
  const draftsPort: AiNativeDraftsStore = pg ? new AiNativeDraftsRepository(pg) : draftsStore;
  const experimentsPort: AiNativeExperimentsStore = pg ? new AiNativeExperimentsRepository(pg) : experimentsStore;
  const profilePort = pg ? new AiNativeProfileRepository(pg) : profilesStore;
  const contextPort: AiNativeContextStore = pg
    ? new AiNativeContextRepository(pg, sessionPort as AiNativeSessionRepository, profilePort as AiNativeProfileRepository, experimentsPort as AiNativeExperimentsRepository)
    : new AiNativeContextMemoryStore(sessionStore, profilesStore, experimentsStore);
  const memoryTables: AiNativeMemoryTablesStore = pg
    ? new AiNativeMemoryRepository(pg, sessionPort as AiNativeSessionRepository, profilePort as AiNativeProfileRepository, experimentsPort as AiNativeExperimentsRepository)
    : new AiNativeMemoryTablesMemoryStore(sessionStore, profilesStore, experimentsStore);
  const providerStore = pg ? new AiNativeProviderRepository(pg, sessionPort as AiNativeSessionRepository) : new AiNativeProviderMemoryStore(sessionStore);

  // Analysis: real governor / market / ingest / service / outbox; the LocalSubprocessRunner (real Python worker).
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(analysisPort, clock, config);
  const market = new AiNativeMarketContextService(analysisPort, clock, config, null, null);
  const ingest = new AiNativeAnalysisIngestService(analysisPort, governor, clock, config, wakeup);
  const transport: AiNativeAnalysisTransport = new LocalSubprocessRunner(config, ingest);
  const analyses = new AiNativeAnalysisService(analysisPort, sessionPort, market, governor, clock, config, wakeup, transport, fanout);
  // A3-W3B (QF-GW-26): the real preview service and its job builder (preview.request runs end to end; FEATURE_AI_NATIVE_PREVIEW gates it).
  const authoringPort: AiNativeAuthoringStore = pg
    ? new AiNativeAuthoringRepository(pg, analysisPort as AiNativeAnalysisRepository, draftsPort as AiNativeDraftsRepository)
    : new AiNativeAuthoringMemoryStore(analysisStore, draftsStore);
  const outbox = new AiNativeAnalysisOutboxService(analysisPort, governor, market, transport, ingest, clock, config, wakeup, new AiNativePreviewJobs(authoringPort, market, clock));
  const previews = new AiNativePreviewService(authoringPort, market, governor, wakeup, transport, clock, config, null, analyses);

  // Drafts and proposals.
  const drafts = new AiNativeDraftsService(draftsPort, clock, config, new AiNativeDraftTemplates(), sessionPort, fanout, null, null, null, analysisLookupOver(analyses));
  const proposals = new AiNativeProposalsService(draftsPort, clock, drafts);

  // Experiments: scripted compile facts (e) and the S6 scripted run authority (d).
  const authority = new BatchScriptedRunAuthority(clock, CELL_ALPHA.alpha_version_id);
  const compiler = new ScriptedCompileFacts();
  const dispatcher = new AiNativeDispatcherService(experimentsPort, clock, config, authority);
  const pacing = new AiNativeDispatchPacingService(experimentsPort, clock, config, authority);
  const experiments = new AiNativeExperimentsService(experimentsPort, clock, config, compiler as never, sessionPort, fanout, dispatcher, pacing);
  const experimentAxis = new AiNativeExperimentAxis(experimentsPort, experiments, clock);
  const remaining = new AiNativeDispatchRemainingService(experimentsPort, clock, config, dispatcher, pacing, experiments);
  const continuations = new AiNativeBatchContinuationService(experimentsPort, clock, config, experiments);
  const controls = new AiNativeExperimentControlsService(experimentsPort, clock, config, experiments);
  const revocations = new AiNativeApprovalRevokeService(experimentsPort, clock, experiments);
  const cancels = new AiNativeRunCancelService(experimentsPort, clock, config, authority, experiments);
  const reads = new AiNativeCommandReadService(experimentsPort, clock, authority);
  const commands = new AiNativeCommandsService(experimentsPort, clock, dispatcher, new UnavailableCommandLookup(), experiments, pacing, config);

  // Memory: readout / reviews / proposals / profiles; the review readiness read is double (f).
  const findings = new AiNativeEvidenceFindingCheck(new ReviewReadyFixtureEvidence(), config, clock);
  const memoryProposals = new AiNativeMemoryProposalsService(memoryTables, clock, findings, config);
  const readouts = new AiNativeReadoutService(memoryTables, clock, config);
  const profiles = new AiNativeProfileService(profilePort as never, clock, undefined, config as never, findings);
  const isMember = async (workspaceId: string, userId: string) => memberships.has(`${workspaceId}\u0000${userId}`);
  const lexical = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), new FixtureLexicalSource(), { isMember }, clock, config);

  // Provider stack, as the module binds it: the adapter slot filled by configuration behind the validating boundary.
  let materializerRef: AiNativeContextMaterializerService | null = null;
  const testAdapter: ScriptedTestAdapter | null = (config as { AI_NATIVE_PROVIDER_ADAPTER_MODE?: string }).AI_NATIVE_PROVIDER_ADAPTER_MODE === "TEST_ADAPTER"
    ? (options.hooks
      ? new ScriptedTestAdapter({ pull: () => materializerRef, scenarios: TEST_ADAPTER_SCENARIOS, ...options.hooks })
      : createScriptedTestAdapter(() => materializerRef, { secondProfile: (config as { AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE?: string }).AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE ?? "" }))
    : null;
  const bridge = providerBridge(config, providerAdapterFor(config, options.native ?? null, testAdapter), new UnavailableBridge());
  const actorContexts = new AiNativeActorContextService(providerStore);
  const capabilities = new AiNativeCapabilityService(bridge, actorContexts, clock, config, providerStore, null);
  const providerGateway = new AiNativeProviderGateway(capabilities, providerStore, clock);
  const materializer = new AiNativeContextMaterializerService(actorContexts, contextPort, providerStore, capabilities);
  materializerRef = materializer;
  const providerAxis = new AiNativeProviderAxisService(providerStore, capabilities);
  const provider = new AiNativeProviderService(sessionPort, providerStore, capabilities, fanout, clock);
  const usageV2 = new AiNativeUsageV2Service(sessionPort, clock, config as never, null, providerStore);

  // Gateway: the real tool executor over the real services and the FIXTURE readers (double (c)).
  const toolServices = new Map<symbol, unknown>([
    [AI_NATIVE_ANALYSIS_TOOL_SERVICES, { market, analyses }],
    [AI_NATIVE_DRAFT_TOOL_SERVICES, { drafts, proposals }],
    [AI_NATIVE_EXPERIMENT_TOOL_SERVICES, { experiments, sources: { agentSource: async (actor: { actorUserId: string; workspaceId: string }, source: { draft_id?: string; revision_id?: string }) => {
      // The compile service's draft path, verbatim (as in the S11-C3 cell): a pinned workspace revision, no upstream read.
      if (!source.draft_id || !source.revision_id) throw new Error("registered sources need the research reads (not wired in process)");
      const read = await drafts.readForTool(actor, source.draft_id, source.revision_id);
      return { kind: "WORKSPACE_REVISION", draft_id: source.draft_id, revision_id: read.revision.revision_id, digest: read.revision.source_digest };
    } } }],
    [AI_NATIVE_MEMORY_TOOL_SERVICES, { proposals: memoryProposals, readouts, profiles }],
    // A3-W3B: previews are real; Check candidate is double (g), off (its research gates are not wired in process), so authoring.read_validation fails typed.
    [AI_NATIVE_AUTHORING_TOOL_SERVICES, { previews, validations: { enabled: () => false, get: async () => { throw new Error("off"); }, latestOfRevision: async () => { throw new Error("off"); } } }],
    [AI_NATIVE_LEXICAL_INDEX, lexical],
    [AI_NATIVE_READ_VIEWS_GATE, readViewsGateFor(config)],
    [AI_NATIVE_ALPHA_READER, new FixtureAlphaReader()],
    [AI_NATIVE_CAPABILITIES_READER, new FixtureCapabilitiesReader()],
    [AI_NATIVE_RUN_SPEC_READER, new FixtureRunSpecReader()],
    [AI_NATIVE_RUN_LIBRARY_READER, new FixtureRunLibraryReader()],
    [AI_NATIVE_EVIDENCE_BUNDLE_READER, new FixtureEvidenceBundleReader()],
    [AI_NATIVE_SPLIT_READER, new FixtureSplitReader()],
    [AI_NATIVE_SEARCH_READER, new FixtureSearchReader()],
    [AI_NATIVE_FREEZE_READER, new FixtureFreezeReader()],
    [AI_NATIVE_REPLAY_READER, new FixtureReplayReader()],
    [AI_NATIVE_SERIES_READER, new FixtureSeriesReader()],
    [AI_NATIVE_COMPARE_READER, new FixtureCompareReader()],
    [AI_NATIVE_LINEAGE_READER, new FixtureLineageReader()],
    [AI_NATIVE_REPORT_READER, new FixtureReportReader()],
    [AI_NATIVE_RELEASE_CANDIDATE_READER, new FixtureReleaseCandidateReader()],
    [AI_NATIVE_RUN_PROGRESS_READER, new FixtureRunProgressReader()],
  ]);
  const tools = new AiNativeToolExecutor(new FixtureEvidenceReader(), { get: <T>(token: symbol) => (toolServices.get(token) as T | undefined) ?? null });
  const gateway = new AgentGateway(sessionPort, bridge, fanout, clock, tools, providerGateway, config);
  const expiry = new AiNativeInteractionExpiry(sessionPort, fanout, config, gateway);
  const worker = new AiNativeTurnWorker(sessionPort, gateway, clock, config, expiry);
  const sessions = new AiNativeSessionService(sessionPort, fanout, clock, undefined, new FixtureEvidenceReader(), analyses, null, experimentAxis, null, config,
    providerAxis, usageV2);
  const planner = new AiNativeContextPlanner(contextPort, config);
  const messages = new AiNativeMessageService(sessionPort, fanout, clock, gateway, worker, config, analyses, planner);
  const reviews = new AiNativeReviewsService(memoryTables, clock, findings, fanout, worker, config, planner);

  const identity = new IdentityDouble(options.actors, isMember);
  const controllers: Array<Type<unknown>> = [
    AiNativeSessionController, AiNativeAnalysisController, AiNativeAnalysisIngressController, AiNativeDraftsController, AiNativeExperimentsController,
    AiNativeExperimentApprovalsController, AiNativeExperimentBatchController, AiNativeExperimentDispatchRemainingController, AiNativeExperimentControlsController,
    AiNativeCommandRunCancelController, AiNativeCommandsController, AiNativeCommandDispatchController, AiNativeReviewsController, AiNativeProviderController,
    AiNativePreviewController, // A3-W3B: the person's preview reads (GET previews), gated by FEATURE_AI_NATIVE_PREVIEW
  ];
  const providers: Provider[] = [
    { provide: CONTROL_API_CONFIG, useValue: config },
    { provide: AuthService, useValue: identity.authService() },
    { provide: WorkspacesRepository, useValue: identity.workspaces() },
    { provide: AiNativeSessionService, useValue: sessions },
    { provide: AiNativeMessageService, useValue: messages },
    { provide: AiNativeEventsFanout, useValue: fanout },
    { provide: AiNativeMarketContextService, useValue: market },
    { provide: AiNativeAnalysisService, useValue: analyses },
    { provide: AiNativeAnalysisIngestService, useValue: ingest },
    { provide: AiNativeDraftsService, useValue: drafts },
    { provide: AiNativeProposalsService, useValue: proposals },
    { provide: AiNativePreviewService, useValue: previews },
    { provide: AiNativeExperimentsService, useValue: experiments },
    { provide: AiNativeDispatchRemainingService, useValue: remaining },
    { provide: AiNativeBatchContinuationService, useValue: continuations },
    { provide: AiNativeExperimentControlsService, useValue: controls },
    { provide: AiNativeApprovalRevokeService, useValue: revocations },
    { provide: AiNativeRunCancelService, useValue: cancels },
    { provide: AiNativeCommandReadService, useValue: reads },
    { provide: AiNativeCommandsService, useValue: commands },
    { provide: AiNativeReviewsService, useValue: reviews },
    { provide: AiNativeProviderService, useValue: provider },
  ];
  class AiNativeS12P3CellModule {}
  const module: DynamicModule = { module: AiNativeS12P3CellModule, controllers, providers };
  const app = await NestFactory.create<NestFastifyApplication>(module, new FastifyAdapter(), { logger: false, abortOnError: false });
  app.useGlobalFilters(new HttpErrorFilter());
  await app.register(fastifyCookie as never);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const headersFor = (actor: P3Actor, method: string, etag?: string | null): Record<string, string> => {
    const headers: Record<string, string> = { cookie: `__Host-portal_session=${actor.token}; __Host-portal_csrf=${actor.csrf}`, "x-request-id": `req-p3-${randomBytes(6).toString("hex")}` };
    if (method !== "GET") {
      headers.origin = P3_ORIGIN;
      headers["x-portal-csrf"] = actor.csrf;
    }
    if (etag) headers["if-none-match"] = etag;
    return headers;
  };

  /** One request through Fastify `inject` (no socket). */
  const call = async (actor: P3Actor | null, method: "GET" | "POST" | "PATCH", path: string, body?: unknown, etag?: string | null) => {
    const url = path.startsWith("/internal") ? path : `${P3_BASE}${path}`;
    const response = await app.inject({ method, url, headers: actor ? headersFor(actor, method, etag) : {}, payload: body === undefined ? undefined : body as never });
    return { status: response.statusCode, body: response.body, json: <T = Record<string, unknown>>() => response.json() as T, headers: response.headers };
  };

  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}-p3`;

  /** Memory glue: the per-domain session facts the memory stores keep (the repositories read ai_native.sessions). */
  const glue = (sessionId: string, actor: P3Actor, pins: AiNativeContextRef[]) => {
    if (pg) return;
    analysisStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId, pinned_refs: pins as never });
    draftsStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId });
    experimentsStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId });
    profilesStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId, pinned_refs: pins });
  };

  /** Open a session over HTTP (the person's route), optionally pinning refs in a second, real context patch. */
  const openSession = async (actor: P3Actor, mode: "ASK" | "BUILD" = "ASK", pins: AiNativeContextRef[] = []): Promise<string> => {
    const created = await call(actor, "POST", "/sessions", { workspace_id: actor.workspaceId, mode, idempotency_key: key("session") });
    if (created.status !== 201 && created.status !== 200) throw new Error(`session create answered ${created.status} ${created.body.slice(0, 300)}`);
    const sessionId = created.json<{ session: { session_id: string } }>().session.session_id;
    glue(sessionId, actor, []);
    if (pins.length > 0) await pin(actor, sessionId, pins);
    return sessionId;
  };

  const contextRevision = async (actor: P3Actor, sessionId: string): Promise<number> => {
    const snapshot = await call(actor, "GET", `/sessions/${sessionId}/snapshot`);
    if (snapshot.status !== 200) throw new Error(`snapshot answered ${snapshot.status} ${snapshot.body.slice(0, 300)}`);
    return snapshot.json<{ context: { revision: number } }>().context.revision;
  };

  /** Pin refs through the person's context patch route; the memory glue mirrors the pins. */
  const pin = async (actor: P3Actor, sessionId: string, refs: AiNativeContextRef[]): Promise<number> => {
    const revision = await contextRevision(actor, sessionId);
    const patched = await call(actor, "PATCH", `/sessions/${sessionId}/context`, { expected_revision: revision, pin: refs });
    if (patched.status !== 200) throw new Error(`context patch answered ${patched.status} ${patched.body.slice(0, 300)}`);
    const result = patched.json<{ context_revision: number; pinned_refs: AiNativeContextRef[] }>();
    glue(sessionId, actor, result.pinned_refs);
    return result.context_revision;
  };

  /** Send a message over HTTP; the turn runs when `drain()` is awaited (never inside the request). */
  const send = async (actor: P3Actor, sessionId: string, text: string, options: { mode?: "ASK" | "BUILD"; action?: string } = {}) => {
    const revision = await contextRevision(actor, sessionId);
    return call(actor, "POST", `/sessions/${sessionId}/messages`, { client_message_id: key("msg"), idempotency_key: key("send"), text, mode: options.mode ?? "ASK",
      context_revision: revision, ...(options.action ? { action_id: options.action } : {}) });
  };

  const activity = async (actor: P3Actor, sessionId: string, after = 0): Promise<AiNativeEvent[]> => {
    const page = await call(actor, "GET", `/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    if (page.status !== 200) throw new Error(`activity answered ${page.status} ${page.body.slice(0, 300)}`);
    return page.json<{ items: AiNativeEvent[] }>().items;
  };

  /** A blank workspace draft with one revision of `text` (the person's drafts routes). */
  const draft = async (actor: P3Actor, sessionId: string, text = "line_1 = 1\nline_2 = 2\n") => {
    const created = await call(actor, "POST", "/drafts", { origin: { kind: "BLANK" }, session_id: sessionId, idempotency_key: key("draft") });
    if (created.status !== 201) throw new Error(`draft create answered ${created.status} ${created.body.slice(0, 300)}`);
    const body = created.json<{ draft_id: string; head: { revision_id: string } }>();
    const saved = await call(actor, "POST", `/drafts/${body.draft_id}/revisions`, { expected_head_revision_id: body.head.revision_id, source_text: text, idempotency_key: key("rev") });
    if (saved.status !== 201) throw new Error(`revision save answered ${saved.status} ${saved.body.slice(0, 300)}`);
    return { draftId: body.draft_id, revisionId: saved.json<{ revision: { revision_id: string } }>().revision.revision_id };
  };

  /** A world action (an administrator removes the actor from the workspace): every store's membership. */
  const revokeMembership = async (actor: P3Actor) => {
    memberships.delete(`${actor.workspaceId}\u0000${actor.userId}`);
    if (pg) {
      await pg.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [actor.workspaceId, actor.userId]);
      return;
    }
    // The analysis memory store keeps no removable membership (its reads follow the session store); the repositories read SQL.
    for (const member of [sessionStore, draftsStore, experimentsStore, profilesStore]) member.removeMember(actor.workspaceId, actor.userId);
  };

  const drain = async () => {
    await worker.drain();
    await outbox.flush();
    await (transport as { whenIdle?: () => Promise<void> }).whenIdle?.();
    await worker.drain();
  };

  const close = async () => {
    await app.close();
  };

  return {
    app, config, clock, fanout, call, key, openSession, pin, send, activity, draft, revokeMembership, drain, close, artifactRoot,
    storeFamily: pg ? "POSTGRES" as const : "MEMORY" as const,
    sessionStore, analysisStore, draftsStore, experimentsStore, profilesStore, sessionPort, analysisPort, draftsPort, experimentsPort, memoryTables, providerStore,
    analyses, outbox, transport, drafts, proposals, previews, authoringPort, authority, compiler, dispatcher, experiments, remaining, continuations, controls, revocations, commands,
    memoryProposals, readouts, profiles, reviews, findings,
    bridge, testAdapter, actorContexts, capabilities, providerGateway, materializer, provider, usageV2, tools, gateway, expiry, worker, sessions, planner, messages,
  };
}

/** The payload of the first event of a type (optionally after a sequence). */
export function payloadOf(events: AiNativeEvent[], type: string, index = 0): Record<string, unknown> {
  return (events.filter((event) => event.type === type)[index]?.payload ?? {}) as Record<string, unknown>;
}

export function eventsOf(events: AiNativeEvent[], type: string): AiNativeEvent[] {
  return events.filter((event) => event.type === type);
}
