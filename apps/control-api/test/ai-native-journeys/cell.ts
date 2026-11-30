/**
 * S11-C3 · one in-process AI Native cell for the boots (F5-13 / F6-15 /
 * F9-04) and the journeys harness (A: §10.2).
 *
 * The real controllers (session + SSE events, analysis + worker ingress,
 * drafts, experiments with routes 1-15 and the continuation, commands), the
 * real guards (feature gates, the Portal `SessionGuard`, the ingress
 * principal check) and the real services, wired as `ai-native.module.ts`
 * binds them, on the memory stores. Every request goes through Fastify
 * `app.inject` with the actor's own session cookie and CSRF token: no
 * listener, no socket, no port.
 *
 * Doubles, each named in the report: (a) identity — `AuthService` /
 * `WorkspacesRepository` behind the real SessionGuard (Portal login needs an
 * Access JWKS listener), a fresh PortalUser per request (the S9-L1 pattern);
 * (b) model events — FixtureBridge, or the S8 ScriptedBridge test adapter;
 * (c) run authority — the S6 scripted authority (never QuantBT, never
 * presented as a canonical run); (d) compile facts — scripted setup facts
 * (the research reads are upstream). The analysis runtime is real: either
 * the LocalSubprocessRunner, or `IngressWorkerTransport`, which runs the
 * real Python worker with the runner's own argv and posts its result
 * document to the real worker ingress over HTTP with a signed principal.
 *
 * S11-G1 (F15-21): `database` selects the store family. Absent (default) →
 * the memory stores above, unchanged. A pool of a disposable, migrated
 * PostgreSQL database → the real repositories (session, analysis, drafts,
 * experiments, profile, context) on it; the actors are seeded as users,
 * workspaces and memberships, the memory-store fields of the cell refuse any
 * read (a memory read on that lane would pass vacuously), and the facts the
 * journeys check are read back through `persisted` by SQL.
 *
 * S11-K2 (A: 10.5): the review path (memory tables of the lane, the memory
 * proposals / readout / reviews services, route S7-1 / S7-2) and the lexical
 * index for journey C. Two more labelled doubles: the review readiness read
 * (`ReviewReadyFixtureEvidence`) and the FIXTURE lexical source behind an
 * in-process index store. The review route answers only with READOUT +
 * REVIEWS on (the journeys set them; the boots leave them off).
 */

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { DynamicModule, Provider, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import fastifyCookie from "@fastify/cookie";
import type { Pool } from "pg";

import { sha256 } from "../../src/auth/argon";
import { AuthService } from "../../src/auth/auth.service";
import { PrincipalService } from "../../src/auth/principal";
import type { ControlApiConfig } from "../../src/config";
import type { PortalUser } from "../../src/domain";
import { HttpErrorFilter } from "../../src/http-error.filter";
import { WorkspacesRepository } from "../../src/repos/workspaces";
import { IMPORTED_ALPHA_PROFILE } from "../../src/research/imported-alpha.profile";
import { CONTROL_API_CONFIG } from "../../src/tokens";
import { AiNativeAnalysisIngressController } from "../../src/ai-native/analysis/analysis-ingress.controller";
import { AiNativeAnalysisController } from "../../src/ai-native/analysis/analysis.controller";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup, resolveFromRepository, stagingDirectory } from "../../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport, AiNativeJobSubject } from "../../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService } from "../../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../../src/ai-native/analysis/analysis.store";
import { AI_NATIVE_ANALYSIS_TOOL_SERVICES } from "../../src/ai-native/analysis/analysis.tools";
import { AiNativeAnalysisGovernor } from "../../src/ai-native/analysis/governor.service";
import { LocalSubprocessRunner, localRunnerCommand } from "../../src/ai-native/analysis/local-runner";
import { AiNativeMarketContextService } from "../../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../../src/ai-native/analysis/outbox.service";
import type { AgentBridgePort } from "../../src/ai-native/bridge/contract";
import { FixtureBridge } from "../../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../../src/ai-native/clock";
import { analysisLookupOver } from "../../src/ai-native/drafts/analysis-origin";
import { AiNativeDraftsController } from "../../src/ai-native/drafts/drafts.controller";
import { AiNativeDraftsMemoryStore } from "../../src/ai-native/drafts/drafts.memory-store";
import { AiNativeDraftsService } from "../../src/ai-native/drafts/drafts.service";
import { AI_NATIVE_DRAFT_TOOL_SERVICES } from "../../src/ai-native/drafts/drafts.tools";
import { AiNativeProposalsService } from "../../src/ai-native/drafts/proposals.service";
import { AiNativeDraftTemplates } from "../../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../../src/ai-native/events.fanout";
import type { ReuseVerificationResult } from "../../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../../src/ai-native/experiments/compiler";
import {
  AiNativeCommandRunCancelController,
  AiNativeExperimentControlsController,
  AiNativeExperimentDispatchRemainingController,
} from "../../src/ai-native/experiments/dispatch/batch.controller";
import { AiNativeCommandReadService } from "../../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeCommandsController } from "../../src/ai-native/experiments/dispatch/commands.controller";
import { AiNativeBatchContinuationService } from "../../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeExperimentControlsService } from "../../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService } from "../../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeCommandsService } from "../../src/ai-native/experiments/dispatch/reconcile.service";
import { AiNativeApprovalRevokeService } from "../../src/ai-native/experiments/dispatch/revoke.service";
import { AiNativeRunCancelService } from "../../src/ai-native/experiments/dispatch/run-cancel.service";
import { UnavailableCommandLookup } from "../../src/ai-native/experiments/dispatch/run-admission.port";
import { AiNativeExperimentAxis } from "../../src/ai-native/experiments/experiments.axis";
import {
  AiNativeExperimentApprovalsController,
  AiNativeExperimentBatchController,
  AiNativeExperimentsController,
} from "../../src/ai-native/experiments/experiments.controller";
import { AiNativeExperimentsMemoryStore } from "../../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService } from "../../src/ai-native/experiments/experiments.service";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES } from "../../src/ai-native/experiments/experiments.tools";
import { AgentGateway } from "../../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../../src/ai-native/message.service";
import { AiNativeSessionController } from "../../src/ai-native/session.controller";
import { AiNativeMemoryStore } from "../../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../../src/ai-native/session.service";
// S11-E1 (C3 leftover): the context v1 planner composed on the memory stores (journey C variant).
import { AiNativeContextMemoryStore } from "../../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../../src/ai-native/context/context-planner";
import { AiNativeProfileMemoryStore } from "../../src/ai-native/profile/profile.memory-store";
// S11-G1 (F15-21): the PostgreSQL store family (the real repositories) for the DB-lane variant.
import { AiNativeAnalysisRepository } from "../../src/ai-native/analysis/analysis.repository";
import type { AiNativeAnalysisStore } from "../../src/ai-native/analysis/analysis.store";
import { AiNativeContextRepository } from "../../src/ai-native/context/context.repository";
import type { AiNativeContextStore } from "../../src/ai-native/context/context.store";
import { AiNativeDraftsRepository } from "../../src/ai-native/drafts/drafts.repository";
import type { AiNativeDraftsStore } from "../../src/ai-native/drafts/drafts.store";
import { AiNativeExperimentsRepository } from "../../src/ai-native/experiments/experiments.repository";
import type { AiNativeExperimentsStore } from "../../src/ai-native/experiments/experiments.store";
import { AiNativeProfileRepository } from "../../src/ai-native/profile/profile.repository";
import { AiNativeSessionRepository } from "../../src/ai-native/session.repository";
import type { AiNativeStore } from "../../src/ai-native/session.store";
import { BatchScriptedRunAuthority } from "../ai-native-faults.scripted-admission";
// S11-K2 (A: 10.5): journey C source proposal, RAG retrieval and the review / decision half on the test adapter.
import { AI_NATIVE_LEXICAL_INDEX, AiNativeLexicalIndex, AiNativeLexicalMemoryStore, FixtureLexicalSource } from "../../src/ai-native/context/readers/lexical-index";
import { AiNativeMemoryTablesMemoryStore } from "../../src/ai-native/memory/memory.memory-store";
import { AiNativeEvidenceFindingCheck } from "../../src/ai-native/memory/memory.ports";
import { AiNativeMemoryRepository } from "../../src/ai-native/memory/memory.repository";
import type { AiNativeMemoryStore as AiNativeMemoryTablesStore } from "../../src/ai-native/memory/memory.store";
import { AI_NATIVE_MEMORY_TOOL_SERVICES } from "../../src/ai-native/memory/memory.tools";
import { AiNativeMemoryProposalsService } from "../../src/ai-native/memory/proposals.service";
import { AiNativeReadoutService } from "../../src/ai-native/memory/readout.service";
import { AiNativeReviewsController } from "../../src/ai-native/memory/reviews.controller";
import { AiNativeReviewsService } from "../../src/ai-native/memory/reviews.service";
import { ReviewReadyFixtureEvidence } from "../../src/ai-native/provider/conformance/scenarios";
import { testConfig } from "../harness";

export const CELL_BASE = "/api/v1/quantbt/ai-native";
export const CELL_ORIGIN = "https://portal.primusspark.com";
export const CELL_INGRESS_SECRET = "s11-c3-test-principal-secret-0001";
export const CELL_ALPHA = { alpha_id: "a_c3_imported", alpha_version_id: "av_c3_imported_1_0_0" };
export const CELL_TEMPLATE_ID = "sma-regime-example@1.0.0";

export interface CellActor {
  userId: string;
  workspaceId: string;
  sessionId: string;
  token: string;
  csrf: string;
}

export function cellActor(tag: string, workspaceId: string): CellActor {
  return { userId: `usr_${tag}`, workspaceId, sessionId: `ps_${tag}`, token: `tok-${tag}-${randomBytes(6).toString("hex")}`, csrf: `csrf-${tag}-${randomBytes(6).toString("hex")}` };
}

/** The guard's identity lookup (test double): token → session row, a fresh PortalUser per request. */
class IdentityDouble {
  readonly usersHanded = new Set<PortalUser>();
  private readonly byToken = new Map<string, CellActor>();
  private readonly byUser = new Map<string, CellActor>();
  constructor(actors: readonly CellActor[], private readonly role: "ADMIN" | "USER") {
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
          const user = {
            userId: actor.userId, username: actor.userId, displayName: actor.userId, role: this.role, status: "ACTIVE", mustChangePassword: false,
            failedLoginCount: 0, lockedUntil: null, sessionVersion: 1, createdAt: new Date(0), updatedAt: new Date(0), disabledAt: null,
            accountRevision: 1, archivedAt: null,
          } as unknown as PortalUser;
          this.usersHanded.add(user);
          return user;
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
    };
  }
}

/**
 * The analysis transport of F6-15: the real Python worker with the local
 * runner's exact argv, its result document posted to the real worker
 * ingress (`POST /internal/ai-native/analysis/:aid/attempts/:atid`) with a
 * signed `ai-native-analysis-worker` principal. RUNNING is posted before
 * the spawn, as the runner reports it after the OS confirms the spawn.
 */
export class IngressWorkerTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST_INGRESS_WORKER" as never;
  app: NestFastifyApplication | null = null;
  readonly posted: Array<{ status: number; result_status: string }> = [];
  private readonly inflight = new Set<Promise<void>>();
  constructor(private readonly config: ControlApiConfig, private readonly secret: string) {}

  available(): boolean {
    return true;
  }

  async publish(subject: AiNativeJobSubject, job: { analysis_id: string; attempt_id: string; fencing_token: number }): Promise<void> {
    // The runner's own staging layout, so the ingest finds STAGED artifacts where the local runner would have put them.
    const { attemptDir, artifactDir } = stagingDirectory(resolveFromRepository(this.config.AI_NATIVE_ARTIFACT_ROOT), job.analysis_id, job.attempt_id);
    mkdirSync(artifactDir, { recursive: true });
    const files = { job: join(attemptDir, "job.json"), out: join(attemptDir, "result.json"), artifactDir };
    writeFileSync(files.job, JSON.stringify(job));
    const run = (async () => {
      await this.post(job.analysis_id, job.attempt_id, {
        schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
        status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null,
        episode_set: null, failure: null,
      });
      const { command, args, cwd } = localRunnerCommand(this.config, files, subject);
      await new Promise<void>((done) => execFile(command, args, { cwd, timeout: 120_000,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1", PYTHONHASHSEED: "0" } }, () => done()));
      await this.post(job.analysis_id, job.attempt_id, JSON.parse(readFileSync(files.out, "utf8")) as Record<string, unknown>);
    })().catch(() => undefined);
    this.inflight.add(run);
    void run.finally(() => this.inflight.delete(run));
  }

  async drain(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight]);
  }

  private async post(analysisId: string, attemptId: string, body: Record<string, unknown>): Promise<void> {
    if (!this.app) throw new Error("ingress transport has no app");
    const principal = new PrincipalService(this.secret).sign({ principalId: "ai-native-analysis-worker", username: "ai-native-analysis-worker", accessSubject: null,
      accessEmail: null, role: "ADMIN", authnMethods: ["ai_native_analysis_writer"], sessionId: "worker", mustChangePassword: false, issuedAt: "" } as never);
    const response = await this.app.inject({ method: "POST", url: `/internal/ai-native/analysis/${analysisId}/attempts/${attemptId}`,
      headers: { "x-portal-principal": principal, "content-type": "application/json" }, payload: JSON.stringify(body) });
    this.posted.push({ status: response.statusCode, result_status: String(body.status) });
  }
}

const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});

/** Scripted compile facts (the research setup reads are upstream): one imported p17 AlphaVersion with one int parameter. */
export class ScriptedCompileFacts {
  readonly label = "SCRIPTED_COMPILE_FACTS";
  async facts(): Promise<CompileFacts> {
    return { source: { kind: "REGISTERED", ...CELL_ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null };
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => ({ ...item, outcome: "VERIFIED" as const,
      native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id, status: "COMPLETED", readiness: "SEALED" } }));
  }
}

export type CellRunner = "LOCAL_SUBPROCESS" | "INGRESS_WORKER";

export interface CellOptions {
  actors: CellActor[];
  role?: "ADMIN" | "USER";
  flags?: Record<string, string>;
  runner?: CellRunner;
  bridge?: AgentBridgePort;
  /* S11-E1 (C3 leftover): compose the context v1 planner (FEATURE_AI_NATIVE_CONTEXT_V1 on); default off (the S11-C3 cell). */
  contextV1?: boolean;
  /* S11-G1 (F15-21): the store family. Absent → memory stores (the S11-C3 cell); a pool of a disposable, migrated database → the repositories. */
  database?: Pool;
}

export type Cell = Awaited<ReturnType<typeof bootCell>>;

/** S11-G1: which store family the cell runs on. */
export type CellStoreFamily = "MEMORY" | "POSTGRES";

/** S11-G1: the persisted facts the journeys check, read from the memory state or by SQL (scoped to one workspace on the POSTGRES lane). */
export interface CellPersisted {
  /** Experiments and dispatch commands that exist. */
  experimentCounts(workspaceId: string): Promise<{ experiments: number; commands: number }>;
  /** Every approval row, serialized in a stable order (compared before / after a step). */
  approvalsDigest(workspaceId: string): Promise<string>;
  /** Status and author of every plan revision. */
  planRevisions(workspaceId: string): Promise<Array<{ compilation_status: string; author: string }>>;
  /** The persisted origin of one analysis (null when absent). */
  analysisOrigin(workspaceId: string, analysisId: string): Promise<string | null>;
  /** The context plan of every turn attempt (null when the attempt has none). */
  attemptPlans(workspaceId: string): Promise<Array<unknown | null>>;
  /* S11-K2 (A: 10.5): draft proposals by author kind, and every review attempt with whether its output is stored. */
  proposalAuthors(workspaceId: string): Promise<string[]>;
  reviewOutputs(workspaceId: string): Promise<Array<{ review_id: string; has_output: boolean }>>;
}

/** S11-G1: a memory-store field on the POSTGRES lane refuses every read, so no check can pass on empty memory state. */
function memoryLaneOnly<T>(name: string): T {
  return new Proxy({}, { get: (_target, property) => {
    if (typeof property === "symbol" || property === "then") return undefined;
    throw new Error(`${name}.${property}: a memory-store read on the POSTGRES lane (use cell.persisted)`);
  } }) as T;
}

/** S11-G1: users, workspaces and memberships of the actors (disposable database only; idempotent). */
async function seedCellActors(database: Pool, actors: readonly CellActor[]): Promise<void> {
  for (const actor of actors) {
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, 'USER', 'ACTIVE', false) ON CONFLICT DO NOTHING`, [actor.userId]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2) ON CONFLICT DO NOTHING", [actor.workspaceId, actor.userId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER') ON CONFLICT DO NOTHING", [actor.workspaceId, actor.userId]);
  }
}

/** S11-G1: the same facts by SQL, every read filtered by the workspace. */
function sqlPersisted(database: Pool): CellPersisted {
  const rows = async <R>(sql: string, params: unknown[]): Promise<R[]> => (await database.query(sql, params)).rows as R[];
  return {
    experimentCounts: async (workspaceId) => {
      const [row] = await rows<{ experiments: string; commands: string }>(`SELECT
          (SELECT count(*) FROM ai_native.experiments WHERE workspace_id = $1)::text AS experiments,
          (SELECT count(*) FROM ai_native.dispatch_commands WHERE workspace_id = $1)::text AS commands`, [workspaceId]);
      return { experiments: Number(row!.experiments), commands: Number(row!.commands) };
    },
    approvalsDigest: async (workspaceId) => JSON.stringify((await rows<{ row: string }>(
      "SELECT to_jsonb(a)::text AS row FROM ai_native.approvals a WHERE a.workspace_id = $1 ORDER BY a.approval_id", [workspaceId])).map((item) => item.row)),
    planRevisions: async (workspaceId) => rows<{ compilation_status: string; author: string }>(
      "SELECT compilation_status::text AS compilation_status, author::text AS author FROM ai_native.plan_revisions WHERE workspace_id = $1 ORDER BY plan_revision_id",
      [workspaceId]),
    analysisOrigin: async (workspaceId, analysisId) => (await rows<{ origin: string }>(
      "SELECT origin::text AS origin FROM ai_native.analyses WHERE workspace_id = $1 AND analysis_id = $2", [workspaceId, analysisId]))[0]?.origin ?? null,
    attemptPlans: async (workspaceId) => (await rows<{ context_plan: unknown }>(
      `SELECT a.context_plan FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id
        JOIN ai_native.sessions s ON s.session_id = t.session_id AND s.workspace_id = $1 ORDER BY a.attempt_id`, [workspaceId]))
      .map((row) => (typeof row.context_plan === "string" ? JSON.parse(row.context_plan) as unknown : row.context_plan ?? null)),
    // S11-K2 (A: 10.5)
    proposalAuthors: async (workspaceId) => (await rows<{ kind: string }>(
      "SELECT created_by_kind AS kind FROM ai_native.proposals WHERE workspace_id = $1 ORDER BY created_at_utc_ms, proposal_id", [workspaceId])).map((row) => row.kind),
    reviewOutputs: async (workspaceId) => rows<{ review_id: string; has_output: boolean }>(
      `SELECT a.review_id, (o.review_id IS NOT NULL) AS has_output FROM ai_native.review_attempts a
        LEFT JOIN ai_native.review_outputs o ON o.review_id = a.review_id WHERE a.workspace_id = $1 ORDER BY a.created_at_utc_ms, a.review_id`, [workspaceId]),
  };
}

const ALL_FLAGS = {
  FEATURE_AI_NATIVE: "true",
  FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true",
  FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true",
  FEATURE_AI_NATIVE_ANALYSIS: "true",
  FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER: "true",
  FEATURE_AI_NATIVE_DRAFTS: "true",
  FEATURE_AI_NATIVE_EXPERIMENTS: "true",
  FEATURE_AI_NATIVE_DISPATCH: "true",
  FEATURE_AI_NATIVE_BATCH: "true",
  FEATURE_AI_NATIVE_RUN_CANCEL: "true",
  // The context v1 planner (packs, subsets, memory tables) is not composed in this cell, so the ANX-01 compile runs (send kinds stay unoffered).
  FEATURE_AI_NATIVE_CONTEXT_V1: "false",
};

export async function bootCell(options: CellOptions) {
  const artifactRoot = mkdtempSync(join(tmpdir(), "ai-native-c3-cell-"));
  const config = testConfig({
    ...ALL_FLAGS,
    AI_NATIVE_ARTIFACT_ROOT: artifactRoot,
    AI_NATIVE_ANALYSIS_WORKER_DIR: resolve(__dirname, "../../../portal/backend/src/portal_api/ai_native"),
    AI_NATIVE_DISPATCH_TIMEOUT_MS: "5000",
    INTERNAL_PRINCIPAL_SECRET: CELL_INGRESS_SECRET,
    ...(options.contextV1 ? { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } : {}), // S11-E1
    ...(options.flags ?? {}),
  });
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  // S11-G1 (F15-21): the store family; without `database` everything below is the S11-C3 / S11-E1 memory cell.
  const pg = options.database ?? null;
  const storeFamily: CellStoreFamily = pg ? "POSTGRES" : "MEMORY";
  const sessionStore = pg ? memoryLaneOnly<AiNativeMemoryStore>("sessionStore") : new AiNativeMemoryStore(); // S11-G1
  const analysisStore = pg ? memoryLaneOnly<AiNativeAnalysisMemoryStore>("analysisStore") : new AiNativeAnalysisMemoryStore(); // S11-G1
  const draftsStore = pg ? memoryLaneOnly<AiNativeDraftsMemoryStore>("draftsStore") : new AiNativeDraftsMemoryStore(); // S11-G1
  const experimentsStore = pg ? memoryLaneOnly<AiNativeExperimentsMemoryStore>("experimentsStore") : new AiNativeExperimentsMemoryStore(); // S11-G1
  const profilesStore = pg ? memoryLaneOnly<AiNativeProfileMemoryStore>("profilesStore") : new AiNativeProfileMemoryStore(); // S11-E1: read by the context v1 planner only; S11-G1
  if (pg) {
    await seedCellActors(pg, options.actors); // S11-G1
  } else { // S11-G1: the memory memberships, unchanged
    for (const actor of options.actors) {
      profilesStore.addMember(actor.workspaceId, actor.userId); // S11-E1
      sessionStore.addMember(actor.workspaceId, actor.userId);
      analysisStore.addMember(actor.workspaceId, actor.userId);
      draftsStore.addMember(actor.workspaceId, actor.userId);
      experimentsStore.addMember(actor.workspaceId, actor.userId);
    }
  }
  // S11-G1: the ports the services get — the memory stores themselves, or the repositories on the pool.
  const sessionPort: AiNativeStore = pg ? new AiNativeSessionRepository(pg) : sessionStore;
  const analysisPort: AiNativeAnalysisStore = pg ? new AiNativeAnalysisRepository(pg) : analysisStore;
  const draftsPort: AiNativeDraftsStore = pg ? new AiNativeDraftsRepository(pg) : draftsStore;
  const experimentsPort: AiNativeExperimentsStore = pg ? new AiNativeExperimentsRepository(pg) : experimentsStore;
  const contextPort = (): AiNativeContextStore => pg
    ? new AiNativeContextRepository(pg, sessionPort as AiNativeSessionRepository, new AiNativeProfileRepository(pg), experimentsPort as AiNativeExperimentsRepository)
    : new AiNativeContextMemoryStore(sessionStore, profilesStore, experimentsStore);

  // Analysis: real governor / market / ingest / service / outbox; the runner is real (local subprocess or the ingress worker).
  const wakeup = new AiNativeAnalysisWakeup();
  // S11-G1: analysisPort / sessionPort / draftsPort / experimentsPort below are the memory stores on the default lane.
  const governor = new AiNativeAnalysisGovernor(analysisPort, clock, config);
  const market = new AiNativeMarketContextService(analysisPort, clock, config, null, null);
  const ingest = new AiNativeAnalysisIngestService(analysisPort, governor, clock, config, wakeup);
  const ingressTransport = options.runner === "INGRESS_WORKER" ? new IngressWorkerTransport(config, CELL_INGRESS_SECRET) : null;
  const transport: AiNativeAnalysisTransport = ingressTransport ?? new LocalSubprocessRunner(config, ingest);
  const analyses = new AiNativeAnalysisService(analysisPort, sessionPort, market, governor, clock, config, wakeup, transport, fanout);
  const outbox = new AiNativeAnalysisOutboxService(analysisPort, governor, market, transport, ingest, clock, config, wakeup);

  // Drafts: templates from packages/contracts, the ANALYSIS origin port over the S3 analysis read (BR-115).
  const drafts = new AiNativeDraftsService(draftsPort, clock, config, new AiNativeDraftTemplates(), sessionPort, fanout, null, null, null, analysisLookupOver(analyses));
  const proposals = new AiNativeProposalsService(draftsPort, clock, drafts);

  // Experiments: scripted compile facts and the S6 scripted run authority (never QuantBT).
  const authority = new BatchScriptedRunAuthority(clock, CELL_ALPHA.alpha_version_id);
  const compiler = new ScriptedCompileFacts();
  const dispatcher = new AiNativeDispatcherService(experimentsPort, clock, config, authority);
  const pacing = new AiNativeDispatchPacingService(experimentsPort, clock, config, authority);
  const experiments = new AiNativeExperimentsService(experimentsPort, clock, config, compiler as never, sessionPort, fanout, dispatcher, pacing);
  const axis = new AiNativeExperimentAxis(experimentsPort, experiments, clock);
  const remaining = new AiNativeDispatchRemainingService(experimentsPort, clock, config, dispatcher, pacing, experiments);
  const continuations = new AiNativeBatchContinuationService(experimentsPort, clock, config, experiments);
  const controls = new AiNativeExperimentControlsService(experimentsPort, clock, config, experiments);
  const revocations = new AiNativeApprovalRevokeService(experimentsPort, clock, experiments);
  const cancels = new AiNativeRunCancelService(experimentsPort, clock, config, authority, experiments);
  const reads = new AiNativeCommandReadService(experimentsPort, clock, authority);
  const commands = new AiNativeCommandsService(experimentsPort, clock, dispatcher, new UnavailableCommandLookup(), experiments, pacing, config);

  // S11-K2 (A: 10.5): the review path on the memory tables of the lane (memory store, or AiNativeMemoryRepository on the pool); the review
  // readiness read is the labelled ReviewReadyFixtureEvidence double (readiness only, no metric changed); the lexical index reads the
  // labelled FIXTURE lexical source (research lineage / compare fixtures) through an in-process index store, membership over the actors.
  const memoryTables: AiNativeMemoryTablesStore = pg
    ? new AiNativeMemoryRepository(pg, sessionPort as AiNativeSessionRepository, new AiNativeProfileRepository(pg), experimentsPort as AiNativeExperimentsRepository)
    : new AiNativeMemoryTablesMemoryStore(sessionStore, profilesStore, experimentsStore);
  const findings = new AiNativeEvidenceFindingCheck(new ReviewReadyFixtureEvidence(), config, clock);
  const memoryProposals = new AiNativeMemoryProposalsService(memoryTables, clock, findings, config);
  const readouts = new AiNativeReadoutService(memoryTables, clock, config);
  const members = { isMember: async (workspaceId: string, userId: string) => options.actors.some((actor) => actor.workspaceId === workspaceId && actor.userId === userId) };
  const lexical = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), new FixtureLexicalSource(), members, clock, config);

  // Gateway: the bridge (FixtureBridge or the scripted test adapter) and the real tool executor over the real services.
  const bridge = options.bridge ?? new FixtureBridge();
  const toolServices = new Map<symbol, unknown>([
    [AI_NATIVE_ANALYSIS_TOOL_SERVICES, { market, analyses }],
    [AI_NATIVE_DRAFT_TOOL_SERVICES, { drafts, proposals }],
    [AI_NATIVE_EXPERIMENT_TOOL_SERVICES, { experiments, sources: { agentSource: async (actor: { actorUserId: string; workspaceId: string }, source: { draft_id?: string; revision_id?: string }) => {
      // The compile service's draft path, verbatim (`compile.service.ts` agentSource): a pinned workspace revision, no upstream read.
      if (!source.draft_id || !source.revision_id) throw new Error("registered sources need the research reads (not wired in process)");
      const read = await drafts.readForTool(actor, source.draft_id, source.revision_id);
      return { kind: "WORKSPACE_REVISION", draft_id: source.draft_id, revision_id: read.revision.revision_id, digest: read.revision.source_digest };
    } } }],
    // S11-K2 (A: 10.5): reviews.submit / readouts on the memory tables (profiles.read is not wired in this cell); research.search_lexical.
    [AI_NATIVE_MEMORY_TOOL_SERVICES, { proposals: memoryProposals, readouts,
      profiles: { readForTool: async () => { throw new Error("profiles.read is not wired in the journeys cell"); } } }],
    [AI_NATIVE_LEXICAL_INDEX, lexical],
  ]);
  const tools = new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (toolServices.get(token) as T | undefined) ?? null });
  const gateway = new AgentGateway(sessionPort, bridge, fanout, clock, tools, null, config);
  const worker = new AiNativeTurnWorker(sessionPort, gateway, clock, config);
  const sessions = new AiNativeSessionService(sessionPort, fanout, clock, undefined, null, analyses, null, axis, null, config);
  // S11-E1 (C3 leftover): with context v1 the planner (packs, task subsets, compaction, ledger) on the memory stores; off → the ANX-01 compile.
  const planner = options.contextV1 ? new AiNativeContextPlanner(contextPort(), config) : null; // S11-G1: contextPort() is the memory context store by default
  const messages = new AiNativeMessageService(sessionPort, fanout, clock, gateway, worker, config, analyses, planner);
  // S11-K2 (A: 10.5): a person's review request opens a REVIEW task on the same worker (route S7-1, gated by READOUT + REVIEWS).
  const reviews = new AiNativeReviewsService(memoryTables, clock, findings, fanout, worker, config, planner);

  const identity = new IdentityDouble(options.actors, options.role ?? "ADMIN");
  const controllers: Array<Type<unknown>> = [
    AiNativeSessionController, AiNativeAnalysisController, AiNativeAnalysisIngressController, AiNativeDraftsController, AiNativeExperimentsController,
    AiNativeExperimentApprovalsController, AiNativeExperimentBatchController, AiNativeExperimentDispatchRemainingController, AiNativeExperimentControlsController,
    AiNativeCommandRunCancelController, AiNativeCommandsController,
    AiNativeReviewsController, // S11-K2 (A: 10.5)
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
    { provide: AiNativeExperimentsService, useValue: experiments },
    { provide: AiNativeDispatchRemainingService, useValue: remaining },
    { provide: AiNativeBatchContinuationService, useValue: continuations },
    { provide: AiNativeExperimentControlsService, useValue: controls },
    { provide: AiNativeApprovalRevokeService, useValue: revocations },
    { provide: AiNativeRunCancelService, useValue: cancels },
    { provide: AiNativeCommandReadService, useValue: reads },
    { provide: AiNativeCommandsService, useValue: commands },
    { provide: AiNativeReviewsService, useValue: reviews }, // S11-K2 (A: 10.5)
  ];
  class AiNativeS11C3CellModule {}
  const module: DynamicModule = { module: AiNativeS11C3CellModule, controllers, providers };
  const app = await NestFactory.create<NestFastifyApplication>(module, new FastifyAdapter(), { logger: false, abortOnError: false });
  app.useGlobalFilters(new HttpErrorFilter());
  await app.register(fastifyCookie as never);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  if (ingressTransport) ingressTransport.app = app;

  /** The memory stores keep per-domain session facts the repositories read from ai_native.sessions (harness glue, memory lane only). */
  const registerSession = (sessionId: string, actor: CellActor, pinnedRefs: unknown[] = []) => {
    if (pg) return; // S11-G1: the repositories read the session and its pins from ai_native.sessions (written by the session routes)
    analysisStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId, pinned_refs: pinnedRefs as never });
    draftsStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId });
    experimentsStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId });
    profilesStore.addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId, pinned_refs: pinnedRefs as never }); // S11-E1
  };

  const headersFor = (actor: CellActor, method: string, etag?: string | null): Record<string, string> => {
    const headers: Record<string, string> = {
      cookie: `__Host-portal_session=${actor.token}; __Host-portal_csrf=${actor.csrf}`,
      "x-request-id": `req-c3-${randomBytes(6).toString("hex")}`,
    };
    if (method !== "GET") {
      headers.origin = CELL_ORIGIN;
      headers["x-portal-csrf"] = actor.csrf;
    }
    if (etag) headers["if-none-match"] = etag;
    return headers;
  };

  /** One request through Fastify `inject` (no socket). `path` is relative to `/api/v1/quantbt/ai-native` unless it starts with `/internal`. */
  const call = async (actor: CellActor | null, method: "GET" | "POST" | "PATCH", path: string, body?: unknown, etag?: string | null) => {
    const url = path.startsWith("/internal") ? path : `${CELL_BASE}${path}`;
    const response = await app.inject({ method, url, headers: actor ? headersFor(actor, method, etag) : {}, payload: body === undefined ? undefined : body as never });
    return { status: response.statusCode, body: response.body, json: <T = Record<string, unknown>>() => response.json() as T, headers: response.headers };
  };

  const close = async () => {
    await ingressTransport?.drain();
    await app.close();
  };

  /** S11-G1: the persisted facts the journeys check (memory state, or SQL on the POSTGRES lane). */
  const persisted: CellPersisted = pg ? sqlPersisted(pg) : {
    experimentCounts: async () => ({ experiments: experimentsStore.state.experiments.length, commands: experimentsStore.state.commands.length }),
    approvalsDigest: async () => JSON.stringify(experimentsStore.state.approvals),
    planRevisions: async () => experimentsStore.state.revisions.map((plan) => ({ compilation_status: plan.compilation_status, author: plan.author })),
    analysisOrigin: async (_workspaceId, analysisId) => analysisStore.state.analyses.find((analysis) => analysis.analysis_id === analysisId)?.origin ?? null,
    attemptPlans: async () => Object.values(sessionStore.state.attempts).map((row) => row.context_plan ?? null),
    // S11-K2 (A: 10.5)
    proposalAuthors: async () => draftsStore.state.proposals.map((row) => row.created_by_kind),
    reviewOutputs: async () => (memoryTables as AiNativeMemoryTablesMemoryStore).state.attempts
      .map((row) => ({ review_id: row.review_id, has_output: (memoryTables as AiNativeMemoryTablesMemoryStore).state.outputs.some((out) => out.review_id === row.review_id) })),
  };

  return {
    storeFamily /* S11-G1 */, persisted /* S11-G1 */, sessionPort /* S11-G1 */, analysisPort /* S11-G1 */, draftsPort /* S11-G1 */, experimentsPort /* S11-G1 */,
    app, config, clock, fanout, sessionStore, analysisStore, draftsStore, experimentsStore, profilesStore /* S11-E1 */, planner /* S11-E1 */, market, ingest, transport,
    ingressTransport, analyses, outbox,
    drafts, proposals, authority, compiler, dispatcher, pacing, experiments, axis, remaining, continuations, controls, revocations, cancels, reads, commands,
    bridge, tools, gateway, worker, sessions, messages, identity, registerSession, call, close, artifactRoot,
    memoryTables, memoryProposals, readouts, reviews, lexical, // S11-K2 (A: 10.5)
  };
}
