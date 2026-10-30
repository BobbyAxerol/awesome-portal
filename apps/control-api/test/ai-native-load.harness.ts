/**
 * S9-L1 · in-process load and concurrency harness (DX-267, DX-268, DX-282;
 * UXB-T090 in-process half, T091, HF-V1-14 under load).
 *
 * `runLoad({ store, profile, n, cap, write })` composes one cell: the real
 * AI Native controllers (session + SSE events, analysis, experiments,
 * approvals), the real guards (feature gates and the Portal `SessionGuard`)
 * and the real services, wired as `ai-native.module.ts` binds them, on the
 * memory stores (lane IN_PROCESS_FIXTURE_MEMORY) or on the PostgreSQL
 * repositories of a disposable test database (lane IN_PROCESS_FIXTURE_TEST_DB).
 * Every actor request goes through Fastify `app.inject` with that actor's own
 * session cookie and CSRF token; SSE viewers read the real events route
 * through `app.inject({ payloadAsStream: true })` and disconnect by closing
 * the in-process response. Runtimes: FixtureBridge (IDLE), the S8
 * ScriptedBridge behind the declared `scripted_latency.v1` profile (STREAM,
 * SCRIPTED_LATENCY), LocalSubprocessRunner running the real Python worker on
 * FIXTURE bars (ANALYSIS), the scripted run authority in FIXTURE runtime
 * (PROBE). A sampler records heap / RSS, child Python processes (`ps`) and
 * runner in-flight children every 250 ms, and on the test DB the
 * `pg_stat_activity` rows of its own database and the pool counters. The
 * result is `ai_native.load_result.v1`; the invariant checks are pure
 * functions over the recorded facts so each can be shown failing on a
 * control record.
 *
 * What it never does: listen on a socket (`app.listen` is never called),
 * run a load tool, install anything, call a provider, the network or a real
 * QuantBT run, touch a database other than the one it is handed, assert a
 * latency or memory threshold (distributions are recorded and labelled, the
 * Research budget G:1320 is printed beside the peak as a fact), call a
 * number capacity, or write a file unless AI_NATIVE_LOAD_WRITE=1.
 *
 * Identity is a test double behind the real SessionGuard: Portal login needs
 * a Cloudflare Access JWKS listener, so the guard's AuthService lookup maps
 * each actor's cookie token to its session row and builds a fresh PortalUser
 * object per request (as the real lookup does); everything after the guard is
 * product code.
 */

import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import type { DynamicModule, Provider, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import fastifyCookie from "@fastify/cookie";
import { Pool } from "pg";

import { sha256 } from "../src/auth/argon";
import { AuthService } from "../src/auth/auth.service";
import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import { HttpErrorFilter } from "../src/http-error.filter";
import { WorkspacesRepository } from "../src/repos/workspaces";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { CONTROL_API_CONFIG } from "../src/tokens";
import { AiNativeAnalysisController } from "../src/ai-native/analysis/analysis.controller";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService, DEFAULT_ANALYSIS_BUDGET } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore, type AiNativeAnalysisStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { LocalSubprocessRunner } from "../src/ai-native/analysis/local-runner";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import type { AgentBridgePort } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeExperimentAxis } from "../src/ai-native/experiments/experiments.axis";
import { AiNativeExperimentApprovalsController, AiNativeExperimentsController } from "../src/ai-native/experiments/experiments.controller";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService } from "../src/ai-native/experiments/experiments.service";
import type { AiNativeExperimentsStore } from "../src/ai-native/experiments/experiments.store";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeSessionController } from "../src/ai-native/session.controller";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AiNativeStore } from "../src/ai-native/session.store";
import { loadBridgeFixture, ScriptedBridge, type TranscriptItem } from "./ai-native-bridge-conformance.harness";
import { ScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { testConfig } from "./harness";

// ================================================================ profiles

export const REPO_ROOT = resolve(__dirname, "../../..");
export const PROFILES_PATH = resolve(__dirname, "ai-native-load.profiles.json");
export const PROFILES_SCHEMA_PATH = resolve(__dirname, "ai-native-load.profiles.schema.json");
export const DEFAULT_OUT_DIR = resolve(REPO_ROOT, "upgrade/ai_native_loop/implementation/evidence/load");

export type ProfileName = "IDLE" | "STREAM" | "ANALYSIS" | "PROBE" | "MIX";
export type Lane = "IN_PROCESS_FIXTURE_MEMORY" | "IN_PROCESS_FIXTURE_TEST_DB";
type Flags = Record<string, "true" | "false">;

export interface LoadProfiles {
  schema_version: "ai_native.load_profiles.v1";
  sampling: { period_ms: number };
  actors: { count: number; role: "ADMIN" | "USER"; workspaces: Array<{ workspace_id: string; actors: number }> };
  n: { default: number[]; full: number[] };
  "scripted_latency.v1": { ttft_ms: number; chunk_ms: number; chunks: number; label: string };
  profiles: {
    IDLE: { poll_ms: number; window_ms: { default: number; full: number }; full_window_n: number[]; flags: Flags };
    STREAM: { reconnect_after_events: number; duplicate_send: boolean; default_n: number[]; full_n: number[]; timeout_ms_per_session: number; flags: Flags };
    ANALYSIS: { caps: number[]; market: { source_kind: "FIXTURE"; symbol: string; timeframe: string; start_inclusive_utc_ms: number; end_exclusive_utc_ms: number };
      timeout_ms: number; flags: Flags };
    PROBE: { approvals_per_session: number; duplicate_click: boolean; flags: Flags };
    MIX: { weights: Record<Exclude<ProfileName, "MIX">, number>; analysis_cap: number; default_n: number[]; full_n: number[] };
  };
  probes: { capacity: { viewers_before: number; expected: { status: number; code: string } } };
  invariants: Array<{ id: string; text: string; ref: string }>;
  research_budget: { ram_gb_min: number; ram_gb_max: number; source: string };
}

export function loadProfiles(): LoadProfiles {
  return JSON.parse(readFileSync(PROFILES_PATH, "utf8")) as LoadProfiles;
}

/** MIX assignment: floor of N x weight, then the largest remainders, ties in declared order. */
export function mixAssignment(n: number, weights: Record<Exclude<ProfileName, "MIX">, number>): Array<Exclude<ProfileName, "MIX">> {
  const names = Object.keys(weights) as Array<Exclude<ProfileName, "MIX">>;
  const total = names.reduce((sum, name) => sum + weights[name], 0);
  const exact = names.map((name) => ({ name, value: (n * weights[name]) / total }));
  const counts = new Map(exact.map((item) => [item.name, Math.floor(item.value)]));
  let left = n - [...counts.values()].reduce((sum, value) => sum + value, 0);
  const order = [...exact].sort((l, r) => (r.value - Math.floor(r.value)) - (l.value - Math.floor(l.value)) || names.indexOf(l.name) - names.indexOf(r.name));
  for (const item of order) {
    if (left <= 0) break;
    counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
    left -= 1;
  }
  return names.flatMap((name) => Array.from({ length: counts.get(name) ?? 0 }, () => name));
}

// ================================================================ actors

export interface Actor {
  index: number;
  userId: string;
  workspaceId: string;
  token: string;
  csrf: string;
  sessionId: string;
}

export function actorsOf(profiles: LoadProfiles, runTag: string): Actor[] {
  const actors: Actor[] = [];
  for (const workspace of profiles.actors.workspaces) {
    for (let i = 0; i < workspace.actors; i += 1) {
      const index = actors.length;
      actors.push({
        index,
        userId: `usr_load_${String(index).padStart(2, "0")}`,
        workspaceId: workspace.workspace_id,
        token: `load-${runTag}-${index}-${randomBytes(16).toString("hex")}`,
        csrf: randomBytes(18).toString("hex"),
        sessionId: `ps_load_${runTag}_${index}`,
      });
    }
  }
  return actors;
}

const PORTAL_ORIGIN = "https://portal.primusspark.com";
const BASE = "/api/v1/quantbt/ai-native";

/** The guard's identity lookup (test double): token → session row, a fresh PortalUser per request. */
class IdentityDouble {
  readonly usersHanded = new Set<PortalUser>();
  private readonly byToken = new Map<string, Actor>();
  private readonly byUser = new Map<string, Actor>();
  constructor(actors: readonly Actor[], private readonly role: "ADMIN" | "USER") {
    for (const actor of actors) {
      this.byToken.set(actor.token, actor);
      this.byUser.set(actor.userId, actor);
    }
  }

  authService(): unknown {
    const now = () => new Date();
    return {
      sessionFromToken: async (token: string | undefined) => {
        const actor = token ? this.byToken.get(token) : undefined;
        if (!actor) return null;
        return {
          sessionId: actor.sessionId, userId: actor.userId, state: "ACTIVE" as const, sessionVersion: 1, csrfSecretHash: sha256(actor.csrf),
          authenticationTime: now(), idleExpiresAt: new Date(Date.now() + 3_600_000), absoluteExpiresAt: new Date(Date.now() + 3_600_000),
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

// ================================================================ runtimes

/** `scripted_latency.v1` around the S8 ScriptedBridge: ttft before the first text delta, chunk_ms before each next one. */
export class LatencyBridge implements AgentBridgePort {
  constructor(private readonly inner: AgentBridgePort, private readonly latency: { ttft_ms: number; chunk_ms: number }) {}
  getCapabilities: AgentBridgePort["getCapabilities"] = (query) => this.inner.getCapabilities(query);
  startTurn: AgentBridgePort["startTurn"] = (request) => this.inner.startTurn(request);
  resumeTurn: AgentBridgePort["resumeTurn"] = (...args) => this.inner.resumeTurn(...args);
  submitToolResults: AgentBridgePort["submitToolResults"] = (...args) => this.inner.submitToolResults(...args);
  submitInteractionResult: AgentBridgePort["submitInteractionResult"] = (...args) => this.inner.submitInteractionResult(...args);
  cancelModelTurn: AgentBridgePort["cancelModelTurn"] = (...args) => this.inner.cancelModelTurn(...args);
  getTurnStatus: AgentBridgePort["getTurnStatus"] = (...args) => this.inner.getTurnStatus(...args);
  streamTurn: AgentBridgePort["streamTurn"] = (handle, options) => this.delayed(handle, options);

  private async *delayed(...args: Parameters<AgentBridgePort["streamTurn"]>) {
    let deltas = 0;
    for await (const event of this.inner.streamTurn(...args)) {
      if ((event as { type?: string }).type === "text.delta") {
        await sleep(deltas === 0 ? this.latency.ttft_ms : this.latency.chunk_ms);
        deltas += 1;
      }
      yield event;
    }
  }
}

/** The plain-text bridge transcript widened to `chunks` text deltas (request, started, deltas, usage, completed). */
export function streamScript(chunks: number): TranscriptItem[] {
  const base = loadBridgeFixture("transcript_plain_text");
  const [request, started, delta, , usage, completed] = [base[0], base[1], base[2], base[3], base[4], base[5]];
  const items: TranscriptItem[] = [request, started];
  for (let i = 0; i < chunks; i += 1) {
    items.push({ ...delta, event_id: `evt_load_delta_${String(i + 1).padStart(3, "0")}`, sequence: i + 2,
      payload: { ...(delta.payload as object), text: `chunk ${String(i + 1).padStart(2, "0")} ` } });
  }
  items.push({ ...usage, sequence: chunks + 2 }, { ...completed, sequence: chunks + 3 });
  return items;
}

/** Counts in-flight worker children of the real runner at each publish (exact peak beside the `ps` samples). */
class CountingRunner extends LocalSubprocessRunner {
  peakInflight = 0;
  published = 0;
  override async publish(...args: Parameters<LocalSubprocessRunner["publish"]>): Promise<void> {
    await super.publish(...args);
    this.published += 1;
    this.peakInflight = Math.max(this.peakInflight, this.inflightNow());
  }
  inflightNow(): number {
    return (this as unknown as { inflight: Set<unknown> }).inflight.size;
  }
}

// Shapes copied from the S5 fault matrix fixture (ai-native-experiments-faults.spec.ts), never imported from a spec.
const ALPHA = { alpha_id: "a_load_imported", alpha_version_id: "av_load_imported_1_0_0" };
const COMPILE_FACTS: CompileFacts = {
  source: { kind: "REGISTERED", ...ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
};
const probeSpec = (seed: number) => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${"c".repeat(64)}` },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  windows: {
    is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
    oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
    holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
  },
  pins: { rsi_length: 14 }, random_seed: seed, baseline_run_id: null,
});
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

export function pythonVersion(): string | null {
  try {
    const out = execFileSync("python3", ["-I", "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3]); sys.exit(0 if sys.version_info >= (3, 10) else 3)"],
      { encoding: "utf8", timeout: 10_000 }).trim();
    return out || null;
  } catch {
    return null;
  }
}

// ================================================================ cell

export interface CellOptions {
  lane: Lane;
  profile: ProfileName;
  cap: number;
  actors: Actor[];
  role: "ADMIN" | "USER";
  latency: { ttft_ms: number; chunk_ms: number; chunks: number };
  pool?: Pool;
  /** Control cases only: extra objects the PortalUser inspection walks. */
  extraInspected?: Record<string, unknown>;
}

export type Cell = Awaited<ReturnType<typeof bootCell>>;

function cellConfig(profiles: LoadProfiles, cap: number, artifactRoot: string): ControlApiConfig {
  const flags: Flags = {};
  for (const name of ["IDLE", "ANALYSIS", "PROBE"] as const) Object.assign(flags, profiles.profiles[name].flags);
  return testConfig({
    ...flags,
    FEATURE_AI_NATIVE: "true",
    FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false",
    FEATURE_AI_NATIVE_PROVIDER: "false",
    AI_NATIVE_ANALYSIS_MAX_ACTIVE: String(cap),
    AI_NATIVE_ARTIFACT_ROOT: artifactRoot,
    AI_NATIVE_DISPATCH_TIMEOUT_MS: "30000",
  });
}

export async function bootCell(profiles: LoadProfiles, options: CellOptions) {
  const memory = options.lane === "IN_PROCESS_FIXTURE_MEMORY";
  if (!memory && !options.pool) throw new Error("the test-DB lane needs the pool of a disposable database");
  const artifactRoot = mkdtempSync(join(tmpdir(), "ai-native-load-"));
  const config = cellConfig(profiles, options.cap, artifactRoot);
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const sessionStore: AiNativeStore = memory ? new AiNativeMemoryStore() : new AiNativeSessionRepository(options.pool!);
  const analysisStore: AiNativeAnalysisStore = memory ? new AiNativeAnalysisMemoryStore() : new AiNativeAnalysisRepository(options.pool!);
  const experimentsStore: AiNativeExperimentsStore = memory ? new AiNativeExperimentsMemoryStore() : new AiNativeExperimentsRepository(options.pool!);
  if (memory) {
    for (const actor of options.actors) {
      (sessionStore as AiNativeMemoryStore).addMember(actor.workspaceId, actor.userId);
      (analysisStore as AiNativeAnalysisMemoryStore).addMember(actor.workspaceId, actor.userId);
      (experimentsStore as AiNativeExperimentsMemoryStore).addMember(actor.workspaceId, actor.userId);
    }
  }

  const scripted = new ScriptedBridge(streamScript(options.latency.chunks));
  const bridge: AgentBridgePort = options.profile === "STREAM" || options.profile === "MIX" ? new LatencyBridge(scripted, options.latency) : new FixtureBridge();
  const tools = new AiNativeToolExecutor(null);
  const gateway = new AgentGateway(sessionStore, bridge, fanout, clock, tools, null);
  // The worker's 5 s sweep timer is not started (no Nest lifecycle); every committed send kicks it, as in production.
  const worker = new AiNativeTurnWorker(sessionStore, gateway, clock, config);

  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(analysisStore, clock, config);
  const market = new AiNativeMarketContextService(analysisStore, clock, config, null, null);
  const ingest = new AiNativeAnalysisIngestService(analysisStore, governor, clock, config, wakeup);
  const runner = new CountingRunner(config, ingest);
  const analyses = new AiNativeAnalysisService(analysisStore, sessionStore, market, governor, clock, config, wakeup, runner, fanout);
  const outbox = new AiNativeAnalysisOutboxService(analysisStore, governor, market, runner, ingest, clock, config, wakeup);

  const authority = new ScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  authority.runtime = "FIXTURE";
  const dispatcher = new AiNativeDispatcherService(experimentsStore, clock, config, authority);
  const pacing = new AiNativeDispatchPacingService(experimentsStore, clock, config, authority);
  const experiments = new AiNativeExperimentsService(experimentsStore, clock, config, { facts: async () => COMPILE_FACTS } as never,
    sessionStore, fanout, dispatcher, pacing);
  const axis = new AiNativeExperimentAxis(experimentsStore, experiments, clock);

  const sessions = new AiNativeSessionService(sessionStore, fanout, clock, undefined, null, analyses, null, axis, null, config);
  const messages = new AiNativeMessageService(sessionStore, fanout, clock, gateway, worker, config, analyses, null);

  const identity = new IdentityDouble(options.actors, options.role);
  const controllers: Array<Type<unknown>> = [AiNativeSessionController, AiNativeAnalysisController, AiNativeExperimentsController, AiNativeExperimentApprovalsController];
  const providers: Provider[] = [
    { provide: CONTROL_API_CONFIG, useValue: config },
    { provide: AuthService, useValue: identity.authService() },
    { provide: WorkspacesRepository, useValue: identity.workspaces() },
    { provide: AiNativeSessionService, useValue: sessions },
    { provide: AiNativeMessageService, useValue: messages },
    { provide: AiNativeEventsFanout, useValue: fanout },
    { provide: AiNativeMarketContextService, useValue: market },
    { provide: AiNativeAnalysisService, useValue: analyses },
    { provide: AiNativeExperimentsService, useValue: experiments },
  ];
  class AiNativeLoadCellModule {}
  const module: DynamicModule = { module: AiNativeLoadCellModule, controllers, providers };
  const app = await NestFactory.create<NestFastifyApplication>(module, new FastifyAdapter(), { logger: false, abortOnError: false });
  app.useGlobalFilters(new HttpErrorFilter());
  await app.register(fastifyCookie as never);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  /** The memory stores keep per-domain session facts the repositories read from ai_native.sessions (harness glue, memory lane only). */
  const registerSession = (sessionId: string, actor: Actor) => {
    if (!memory) return;
    (analysisStore as AiNativeAnalysisMemoryStore).addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId, pinned_refs: [] });
    (experimentsStore as AiNativeExperimentsMemoryStore).addSession({ session_id: sessionId, workspace_id: actor.workspaceId, owner_user_id: actor.userId });
  };

  /** AI Native objects whose fields the PortalUser inspection walks (the scripted authority is upstream and excluded). */
  const inspected: Record<string, unknown> = {
    sessionStore, analysisStore, experimentsStore, fanout, gateway, worker, wakeup, governor, market, ingest, runner, analyses, outbox,
    dispatcher, pacing, experiments, axis, sessions, messages, bridge, ...(options.extraInspected ?? {}),
  };

  const close = async () => {
    await app.close();
  };

  return { app, config, clock, fanout, sessionStore, analysisStore, experimentsStore, scripted, bridge, gateway, worker, governor, market, ingest, runner, analyses,
    outbox, authority, dispatcher, pacing, experiments, axis, sessions, messages, identity, registerSession, inspected, close, memory, artifactRoot };
}

// ================================================================ HTTP

export interface RouteSample {
  route: string;
  ms: number;
  status: number;
}

export class Recorder {
  readonly routes: RouteSample[] = [];
  readonly lags: number[] = [];
  readonly queueWaits: number[] = [];
  readonly ttfts: number[] = [];
  readonly turnTotals: number[] = [];
  readonly errors: string[] = [];
  /** S12-P15: typed saturation answers (503 `*_UNAVAILABLE`, "retry shortly") of a bounded store, retried by the client; counted, never hidden. */
  readonly sheds: Array<{ route: string; code: string; retries: number; served: boolean }> = [];
  record(route: string, ms: number, status: number): void {
    this.routes.push({ route, ms, status });
  }
}

interface CallOptions {
  body?: unknown;
  etag?: string | null;
  route: string;
  stream?: boolean;
}

function headersFor(actor: Actor, method: string, etag?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    cookie: `__Host-portal_session=${actor.token}; __Host-portal_csrf=${actor.csrf}`,
    "x-request-id": `req-load-${randomBytes(6).toString("hex")}`,
  };
  if (method !== "GET") {
    headers.origin = PORTAL_ORIGIN;
    headers["x-portal-csrf"] = actor.csrf;
  }
  if (etag) headers["if-none-match"] = etag;
  return headers;
}

/** S12-P15 (DB load lane): the retryable typed refusal of a bounded store admission (`BoundedResearchReadAdmission`). */
const SHED_RETRIES = 6;
function shedCode(statusCode: number, body: string): string | null {
  if (statusCode !== 503) return null;
  try {
    const error = (JSON.parse(body) as { error?: { code?: string; message?: string } }).error;
    return error?.code?.endsWith("_UNAVAILABLE") && /saturated; retry shortly/.test(error.message ?? "") ? error.code : null;
  } catch { return null; }
}

/**
 * One request; a typed saturation answer is retried like a client honouring "retry shortly" (backoff 100 ms × 2^k, at most
 * SHED_RETRIES), the same request with the same idempotency key. Every shed is recorded with whether a retry was served.
 */
async function call(cell: Cell, recorder: Recorder, actor: Actor, method: "GET" | "POST", url: string, options: CallOptions) {
  let shed: { route: string; code: string; retries: number; served: boolean } | null = null;
  for (let attempt = 0; ; attempt += 1) {
    const started = performance.now();
    const response = await cell.app.inject({ method, url: `${BASE}${url}`, headers: headersFor(actor, method, options.etag), payload: options.body as never });
    recorder.record(options.route, performance.now() - started, response.statusCode);
    const code = shedCode(response.statusCode, response.body);
    if (code === null || attempt >= SHED_RETRIES) {
      if (shed) { shed.served = code === null; recorder.sheds.push(shed); }
      return response;
    }
    shed = { route: options.route, code, retries: attempt + 1, served: false };
    await sleep(100 * 2 ** attempt);
  }
}

// ================================================================ SSE viewer

export interface ViewerLog {
  status: number;
  code: string | null;
  sequences: number[];
  gaps: string[];
  terminal: boolean;
}

/** One viewer of the real SSE route through `app.inject` (no socket); `close()` is the client disconnect. */
async function openViewer(cell: Cell, recorder: Recorder, actor: Actor, sessionId: string, afterSeq: number,
  onEvent?: (event: { sequence: number; type: string; created_at_utc_ms: number; payload: Record<string, unknown> }) => void, route = "GET /sessions/:id/events (open)") {
  const log: ViewerLog = { status: 0, code: null, sequences: [], gaps: [], terminal: false };
  const started = performance.now();
  const response = await cell.app.inject({ method: "GET", url: `${BASE}/sessions/${sessionId}/events?after_seq=${afterSeq}`, headers: headersFor(actor, "GET"),
    payloadAsStream: true });
  recorder.record(route, performance.now() - started, response.statusCode);
  log.status = response.statusCode;
  const stream = response.stream();
  let buffer = "";
  const done = new Promise<void>((resolveDone) => {
    stream.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (let cut = buffer.indexOf("\n\n"); cut >= 0; cut = buffer.indexOf("\n\n")) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const name = /^event: (.+)$/m.exec(frame)?.[1] ?? "";
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (!data) continue;
        const parsed = JSON.parse(data) as Record<string, unknown>;
        if (name === "ai_native.event") {
          const received = Date.now();
          const event = parsed as { sequence: number; type: string; created_at_utc_ms: number; payload: Record<string, unknown> };
          log.sequences.push(event.sequence);
          recorder.lags.push(received - event.created_at_utc_ms);
          onEvent?.(event);
        } else if (name === "ai_native.gap" || name === "auth.expired") {
          log.gaps.push(String(parsed.reason_code));
          log.terminal = true;
        } else if (name === "") {
          const error = parsed as { error?: { code?: string } };
          log.code = error.error?.code ?? null;
        }
      }
    });
    stream.on("end", () => resolveDone());
    stream.on("close", () => resolveDone());
    stream.on("error", () => resolveDone());
  });
  if (response.statusCode !== 200) {
    await Promise.race([done, sleep(1_000)]);
    if (log.code === null && buffer.trim().startsWith("{")) log.code = (JSON.parse(buffer) as { error?: { code?: string } }).error?.code ?? null;
  }
  const close = async () => {
    (response.raw.res as unknown as { destroy(): void }).destroy();
    await Promise.race([done, sleep(500)]);
  };
  return { log, close, done };
}

// ================================================================ sampler

export interface Sample {
  t_ms: number;
  heap_used: number;
  rss: number;
  python_count: number;
  python_rss: number;
  runner_inflight: number;
  db_activity: number | null;
  pool_total: number | null;
  pool_waiting: number | null;
}

/** Child processes of this test process whose command names python (`ps -eo pid=,ppid=,rss=,comm=`), as the P23 probe reads them. */
export function pythonDescendants(psOutput: string, rootPid: number): Array<{ pid: number; rss: number }> {
  const rows = psOutput.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match ? { pid: Number(match[1]), ppid: Number(match[2]), rss: Number(match[3]) * 1024, comm: match[4] } : null;
  }).filter((row): row is { pid: number; ppid: number; rss: number; comm: string } => row !== null);
  const children = new Map<number, typeof rows>();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  const found: Array<{ pid: number; rss: number }> = [];
  const stack = [rootPid];
  const seen = new Set<number>();
  while (stack.length > 0) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const child of children.get(pid) ?? []) {
      if (/python/i.test(child.comm)) found.push({ pid: child.pid, rss: child.rss });
      stack.push(child.pid);
    }
  }
  return found;
}

class Sampler {
  readonly samples: Sample[] = [];
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private readonly started = performance.now();
  constructor(private readonly periodMs: number, private readonly runner: CountingRunner, private readonly monitor: Pool | null, private readonly pool: Pool | null) {}

  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.periodMs);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    while (this.busy) await sleep(10);
    await this.tick();
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const memoryUsage = process.memoryUsage();
      const ps = await new Promise<string>((resolvePs) => execFile("ps", ["-eo", "pid=,ppid=,rss=,comm="], { timeout: 2_000, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout) => resolvePs(error ? "" : stdout)));
      const python = pythonDescendants(ps, process.pid);
      let dbActivity: number | null = null;
      if (this.monitor) {
        const result = await this.monitor.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()").catch(() => null);
        dbActivity = result?.rows[0]?.n ?? null;
      }
      this.samples.push({
        t_ms: Math.round(performance.now() - this.started), heap_used: memoryUsage.heapUsed, rss: memoryUsage.rss, python_count: python.length,
        python_rss: python.reduce((sum, item) => sum + item.rss, 0), runner_inflight: this.runner.inflightNow(), db_activity: dbActivity,
        pool_total: this.pool ? this.pool.totalCount : null, pool_waiting: this.pool ? this.pool.waitingCount : null,
      });
    } finally {
      this.busy = false;
    }
  }
}

// ================================================================ inspection

export interface CommandFact {
  command_id: string;
  client_intent_id: string;
  plan_revision_id: string;
  actor_user_id: string;
  state: string;
  reason_code: string | null;
  run_id: string | null;
  lease_live: boolean;
}

interface Inspector {
  activeReservations(): Promise<number>;
  duplicateUserTurns(): Promise<number>;
  commands(): Promise<CommandFact[]>;
  rowCounts(): Promise<Record<string, number>>;
}

function memoryInspector(cell: Cell): Inspector {
  const sessions = cell.sessionStore as AiNativeMemoryStore;
  const analysis = cell.analysisStore as AiNativeAnalysisMemoryStore;
  const experiments = cell.experimentsStore as AiNativeExperimentsMemoryStore;
  const size = (value: unknown) => value instanceof Map || value instanceof Set ? value.size : Array.isArray(value) ? value.length
    : typeof value === "object" && value !== null ? Object.keys(value).length : 0;
  return {
    activeReservations: async () => analysis.state.reservations.filter((row) => row.state === "ACTIVE").length,
    duplicateUserTurns: async () => {
      const keys = Object.values(sessions.state.turns).filter((turn) => turn.role === "USER").map((turn) => `${turn.session_id}\u0000${turn.client_message_id}`);
      return keys.length - new Set(keys).size;
    },
    commands: async () => {
      const now = Date.now();
      return experiments.state.commands.map((command) => {
        const states = experiments.state.states.filter((row) => row.command_id === command.command_id).sort((l, r) => l.seq - r.seq);
        const latest = states.at(-1)!;
        const approval = experiments.state.approvals.find((row) => row.approval_id === command.approval_id)!;
        return { command_id: command.command_id, client_intent_id: command.client_intent_id, plan_revision_id: approval.plan_revision_id,
          actor_user_id: approval.actor_user_id, state: latest.state, reason_code: latest.reason_code, run_id: states.find((row) => row.run_id)?.run_id ?? null,
          lease_live: command.lease_expires_at_utc_ms !== null && command.lease_expires_at_utc_ms > now };
      });
    },
    rowCounts: async () => {
      const counts: Record<string, number> = {};
      for (const [prefix, state] of [["session", sessions.state], ["analysis", analysis.state], ["experiments", experiments.state]] as const) {
        for (const [key, value] of Object.entries(state as unknown as Record<string, unknown>)) counts[`memory.${prefix}.${key}`] = size(value);
      }
      return counts;
    },
  };
}

function databaseInspector(pool: Pool): Inspector {
  return {
    activeReservations: async () => (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.resource_reservations WHERE state = 'ACTIVE'")).rows[0]!.n,
    duplicateUserTurns: async () => (await pool.query<{ n: number }>(`SELECT COALESCE(sum(c - 1), 0)::int AS n FROM (
      SELECT count(*) AS c FROM ai_native.turns WHERE role = 'USER' GROUP BY session_id, client_message_id) dup`)).rows[0]!.n,
    commands: async () => (await pool.query<CommandFact>(`
      SELECT c.command_id, c.client_intent_id, a.plan_revision_id, a.actor_user_id, s.state, s.reason_code,
        (SELECT r.run_id FROM ai_native.command_states r WHERE r.command_id = c.command_id AND r.run_id IS NOT NULL LIMIT 1) AS run_id,
        (c.lease_expires_at_utc_ms IS NOT NULL AND c.lease_expires_at_utc_ms > $1::bigint) AS lease_live
      FROM ai_native.dispatch_commands c
      JOIN ai_native.approvals a ON a.approval_id = c.approval_id
      JOIN LATERAL (SELECT state, reason_code FROM ai_native.command_states x WHERE x.command_id = c.command_id ORDER BY seq DESC LIMIT 1) s ON true`,
    [Date.now()])).rows,
    rowCounts: async () => {
      const tables = (await pool.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'ai_native' AND table_type = 'BASE TABLE' ORDER BY table_name`)).rows.map((row) => row.table_name);
      const counts: Record<string, number> = {};
      for (const table of tables) {
        if (!/^[a-z_]+$/.test(table)) continue;
        counts[`ai_native.${table}`] = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_native.${table}`)).rows[0]!.n;
      }
      return counts;
    },
  };
}

/** True when `root` (fields walked, depth ≤ 6) holds one of `users`; the scripted authority is the upstream side and is excluded. */
export function holdsPortalUser(root: unknown, users: ReadonlySet<unknown>, depth = 0, seen = new Set<unknown>()): boolean {
  if (users.has(root)) return true;
  if (typeof root !== "object" || root === null || depth > 6 || seen.has(root) || root instanceof ScriptedRunAuthority || root instanceof Date
    || root instanceof Pool || ArrayBuffer.isView(root)) return false;
  seen.add(root);
  const values = root instanceof Map ? [...root.values(), ...root.keys()] : root instanceof Set ? [...root.values()] : Object.values(root as Record<string, unknown>);
  return values.some((value) => holdsPortalUser(value, users, depth + 1, seen));
}

// ================================================================ record + invariants

export interface SessionEnd {
  session_id: string;
  workspace_id: string;
  profile: Exclude<ProfileName, "MIX">;
  task_state: string | null;
  analysis_status: string | null;
}

export interface ViewerRecord {
  session_id: string;
  first: number[];
  second: number[];
  persisted: number[];
  gaps: string[];
}

export interface AllowanceRecord {
  session_id: string;
  analyses_used: number;
  attempts: number;
  cpu_ms_charged: number;
  cpu_ms_consumed: number;
  unmeasured_attempts: number;
}

export interface ProbeIntent {
  client_intent_id: string;
  runs_at_authority: number;
}

export interface LoadRecord {
  profile: ProfileName;
  n: number;
  cap: number;
  analysis_sessions: number;
  samples: Sample[];
  runner_peak_inflight: number;
  sessions: SessionEnd[];
  duplicate_user_turns: number;
  commands: CommandFact[];
  intents: ProbeIntent[];
  viewers: ViewerRecord[];
  active_reservations: number;
  allowances: AllowanceRecord[];
  capacity: { status: number; code: string | null } | null;
  portal_user_holders: string[];
  isolation: Array<{ request: string; status: number; foreign_ids: number }>;
}

export type InvariantId = "INV-01" | "INV-02" | "INV-03" | "INV-04" | "INV-05" | "INV-06" | "INV-07" | "INV-08" | "INV-09";

const SETTLED_TASK = new Set([null, "IDLE", "WAITING_INPUT", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED", "STOPPED", "COMPLETED", "FAILED"]);
const TERMINAL_ANALYSIS = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);
const SETTLED_COMMAND = new Set(["READY", "WAITING_RESOURCE", "OUTCOME_UNKNOWN", "ADMITTED", "FAILED_BEFORE_ADMISSION", "RUN_LINK_MISMATCH"]);

/** Pure checks over a record; each returns its violations (empty = PASS). */
export const INVARIANT_CHECKS: Record<InvariantId, (record: LoadRecord) => string[]> = {
  "INV-01": (record) => {
    const out: string[] = [];
    for (const sample of record.samples) {
      if (sample.python_count > record.cap) out.push(`t=${sample.t_ms}ms ${sample.python_count} python children > cap ${record.cap}`);
      if (sample.runner_inflight > record.cap) out.push(`t=${sample.t_ms}ms runner in-flight ${sample.runner_inflight} > cap ${record.cap}`);
    }
    if (record.runner_peak_inflight > record.cap) out.push(`runner peak in-flight ${record.runner_peak_inflight} > cap ${record.cap}`);
    const peak = Math.max(record.runner_peak_inflight, ...record.samples.map((sample) => sample.python_count));
    if (record.analysis_sessions > record.cap && peak >= record.analysis_sessions) out.push(`one worker per session: peak ${peak} for ${record.analysis_sessions} analysis sessions`);
    return out;
  },
  "INV-02": (record) => record.sessions.flatMap((end) => {
    const out: string[] = [];
    if (!SETTLED_TASK.has(end.task_state)) out.push(`${end.session_id} (${end.profile}) task ${end.task_state}`);
    if (end.profile === "ANALYSIS" && !(end.analysis_status !== null && TERMINAL_ANALYSIS.has(end.analysis_status))) out.push(`${end.session_id} analysis ${end.analysis_status}`);
    return out;
  }).concat(record.commands.filter((command) => !SETTLED_COMMAND.has(command.state)).map((command) => `${command.command_id} command ${command.state}`)),
  "INV-03": (record) => {
    const out: string[] = [];
    if (record.duplicate_user_turns > 0) out.push(`${record.duplicate_user_turns} duplicate user turn(s) for one client_message_id`);
    const perPlan = new Map<string, number>();
    for (const command of record.commands) perPlan.set(command.plan_revision_id, (perPlan.get(command.plan_revision_id) ?? 0) + 1);
    for (const [plan, count] of perPlan) if (count > 1) out.push(`${count} commands for plan ${plan}`);
    const perIntent = new Map<string, number>();
    for (const command of record.commands) perIntent.set(command.client_intent_id, (perIntent.get(command.client_intent_id) ?? 0) + 1);
    for (const [intent, count] of perIntent) if (count > 1) out.push(`${count} commands for intent ${intent}`);
    for (const intent of record.intents) if (intent.runs_at_authority > 1) out.push(`${intent.runs_at_authority} runs at the authority for ${intent.client_intent_id}`);
    const runs = record.commands.map((command) => command.run_id).filter((run): run is string => run !== null);
    if (new Set(runs).size !== runs.length) out.push("one run linked to two commands");
    return out;
  },
  "INV-04": (record) => record.viewers.flatMap((viewer) => {
    const delivered = [...viewer.first, ...viewer.second];
    const out: string[] = [];
    const counts = new Map<number, number>();
    for (const sequence of delivered) counts.set(sequence, (counts.get(sequence) ?? 0) + 1);
    for (const [sequence, count] of counts) if (count > 1) out.push(`${viewer.session_id} sequence ${sequence} delivered ${count} times`);
    for (const sequence of viewer.persisted) if (!counts.has(sequence)) out.push(`${viewer.session_id} sequence ${sequence} never delivered`);
    for (const sequence of counts.keys()) if (!viewer.persisted.includes(sequence)) out.push(`${viewer.session_id} sequence ${sequence} delivered but not persisted`);
    if (viewer.second.length > 0 && viewer.first.length > 0 && Math.min(...viewer.second) <= Math.max(...viewer.first)) out.push(`${viewer.session_id} replay did not resume after after_seq`);
    if (viewer.gaps.length > 0) out.push(`${viewer.session_id} stream ended with ${viewer.gaps.join(",")}`);
    return out;
  }),
  "INV-05": (record) => {
    const out: string[] = [];
    if (record.active_reservations !== 0) out.push(`${record.active_reservations} ACTIVE reservation(s) at the end`);
    for (const allowance of record.allowances) {
      if (allowance.cpu_ms_charged !== allowance.cpu_ms_consumed) out.push(`${allowance.session_id} charged ${allowance.cpu_ms_charged} ms != consumed ${allowance.cpu_ms_consumed} ms`);
      if (allowance.analyses_used !== allowance.attempts) out.push(`${allowance.session_id} analyses charged ${allowance.analyses_used} != attempts ${allowance.attempts}`);
      if (allowance.unmeasured_attempts > 0) out.push(`${allowance.session_id} ${allowance.unmeasured_attempts} attempt(s) charged an estimate (no measured usage)`);
    }
    return out;
  },
  "INV-06": (record) => {
    const active = new Map<string, number>();
    for (const command of record.commands) {
      const isActive = command.state === "DISPATCHING" || command.state === "OUTCOME_UNKNOWN" || command.state === "ADMITTED" || (command.state === "READY" && command.lease_live);
      if (isActive) active.set(command.actor_user_id, (active.get(command.actor_user_id) ?? 0) + 1);
    }
    return [...active].filter(([, count]) => count > 1).map(([actor, count]) => `${actor} has ${count} active AI runs`);
  },
  "INV-07": (record) => record.capacity === null ? ["capacity probe not run"]
    : record.capacity.status === 503 && record.capacity.code === "AI_NATIVE_EVENTS_CAPACITY" ? []
      : [`21st viewer answered ${record.capacity.status} ${record.capacity.code ?? ""}`.trim()],
  "INV-08": (record) => record.portal_user_holders.map((name) => `${name} holds a PortalUser after the responses`),
  "INV-09": (record) => record.isolation.length === 0 ? ["isolation probe not run"]
    : record.isolation.filter((item) => item.status !== 404 && !(item.request.startsWith("GET /sessions (list)") && item.status === 200))
      .map((item) => `${item.request} answered ${item.status}`)
      .concat(record.isolation.filter((item) => item.foreign_ids > 0).map((item) => `${item.request} listed ${item.foreign_ids} foreign id(s)`)),
};

export function checkInvariants(record: LoadRecord, profiles: LoadProfiles) {
  return profiles.invariants.map((invariant) => {
    const violations = INVARIANT_CHECKS[invariant.id as InvariantId](record);
    return { id: invariant.id, ref: invariant.ref, text: invariant.text, status: violations.length === 0 ? "PASS · fixture" : "FAIL", violations: violations.slice(0, 20) };
  });
}

// ================================================================ distributions

export function quantiles(values: readonly number[]): { count: number; p50: number | null; p95: number | null; max: number | null } {
  if (values.length === 0) return { count: 0, p50: null, p95: null, max: null };
  const sorted = [...values].sort((l, r) => l - r);
  const rank = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
  const round = (value: number) => Math.round(value * 100) / 100;
  return { count: sorted.length, p50: round(rank(0.5)), p95: round(rank(0.95)), max: round(sorted[sorted.length - 1]!) };
}

// ================================================================ drivers

/** S12-P15: after a shed retry the same key may answer a committed create as its replay (200, replayed true), never a second row. */
function createdOrReplayed(response: { statusCode: number; json(): unknown }, expected: number): boolean {
  if (response.statusCode === expected) return true;
  if (response.statusCode !== 200) return false;
  try { return (response.json() as { replayed?: boolean }).replayed === true; } catch { return false; }
}

const sleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms));

interface Ctx {
  cell: Cell;
  recorder: Recorder;
  profiles: LoadProfiles;
  runTag: string;
  full: boolean;
  windowMs: number;
  viewers: ViewerRecord[];
  analysisIds: Map<string, string>;
  ends: SessionEnd[];
  experimentIds: string[];
  experimentsBySession: Map<string, string[]>;
  etags304: { tagged: number; notModified: number };
  keySeq: number;
}

const keyOf = (ctx: Ctx, kind: string) => `load-${ctx.runTag}-${kind}-${String(++ctx.keySeq).padStart(6, "0")}`;

async function openSession(ctx: Ctx, actor: Actor, mode: "ASK" | "BUILD" = "ASK"): Promise<string> {
  const response = await call(ctx.cell, ctx.recorder, actor, "POST", "/sessions", { route: "POST /sessions",
    body: { workspace_id: actor.workspaceId, mode, idempotency_key: keyOf(ctx, "session") } });
  if (!createdOrReplayed(response, 201)) throw new Error(`session create ${response.statusCode} ${response.body}`);
  const sessionId = (response.json() as { session: { session_id: string } }).session.session_id;
  ctx.cell.registerSession(sessionId, actor);
  return sessionId;
}

async function snapshotOf(ctx: Ctx, actor: Actor, sessionId: string, etag: string | null = null) {
  const response = await call(ctx.cell, ctx.recorder, actor, "GET", `/sessions/${sessionId}/snapshot`, { route: "GET /sessions/:id/snapshot", etag });
  if (etag) {
    ctx.etags304.tagged += 1;
    if (response.statusCode === 304) ctx.etags304.notModified += 1;
  }
  return response;
}

async function idleDriver(ctx: Ctx, actor: Actor, sessionId: string, until: number): Promise<void> {
  let snapshotTag: string | null = null;
  let activityTag: string | null = null;
  while (performance.now() < until) {
    const snapshot = await snapshotOf(ctx, actor, sessionId, snapshotTag);
    if (snapshot.statusCode === 200) snapshotTag = String(snapshot.headers.etag);
    const activity = await call(ctx.cell, ctx.recorder, actor, "GET", `/sessions/${sessionId}/activity?after_seq=0&limit=100`,
      { route: "GET /sessions/:id/activity", etag: activityTag });
    ctx.etags304.tagged += activityTag ? 1 : 0;
    if (activityTag && activity.statusCode === 304) ctx.etags304.notModified += 1;
    if (activity.statusCode === 200) activityTag = String(activity.headers.etag);
    const wait = Math.min(ctx.profiles.profiles.IDLE.poll_ms, until - performance.now());
    if (wait > 0) await sleep(wait);
  }
}

async function persistedSequences(ctx: Ctx, actor: Actor, sessionId: string): Promise<number[]> {
  const sequences: number[] = [];
  let after = 0;
  for (let page = 0; page < 20; page += 1) {
    const response = await call(ctx.cell, ctx.recorder, actor, "GET", `/sessions/${sessionId}/activity?after_seq=${after}&limit=200`, { route: "GET /sessions/:id/activity" });
    const items = (response.json() as { items: Array<{ sequence: number }> }).items;
    sequences.push(...items.map((item) => item.sequence));
    if (items.length < 200) break;
    after = items[items.length - 1]!.sequence;
  }
  return sequences;
}

const SETTLED_STREAM_TASK = new Set(["COMPLETED", "FAILED", "STOPPED", "WAITING_INPUT", "WAITING_APPROVAL"]);

async function streamDriver(ctx: Ctx, actor: Actor, sessionId: string, streams: number): Promise<void> {
  const profile = ctx.profiles.profiles.STREAM;
  const record: ViewerRecord = { session_id: sessionId, first: [], second: [], persisted: [], gaps: [] };
  ctx.viewers.push(record);
  let resolveReconnect!: () => void;
  const reconnectDue = new Promise<void>((resolveDue) => { resolveReconnect = resolveDue; });
  let resolveTerminal!: () => void;
  const terminal = new Promise<void>((resolveDone) => { resolveTerminal = resolveDone; });
  let sentAt = 0;
  let firstDelta = true;
  let seenBeforeReconnect = 0;
  const watch = (event: { type: string; payload: Record<string, unknown> }) => {
    if (event.type === "text.delta" && firstDelta) {
      firstDelta = false;
      ctx.recorder.ttfts.push(performance.now() - sentAt);
    }
    if (event.type === "task.state_changed" && SETTLED_STREAM_TASK.has(String(event.payload.to))) resolveTerminal();
  };
  const first = await openViewer(ctx.cell, ctx.recorder, actor, sessionId, 0, (event) => {
    watch(event);
    seenBeforeReconnect += 1;
    if (seenBeforeReconnect >= profile.reconnect_after_events) resolveReconnect();
  });
  const snapshot = await snapshotOf(ctx, actor, sessionId);
  if (snapshot.statusCode !== 200) throw new Error(`snapshot ${snapshot.statusCode} ${snapshot.body.slice(0, 200)}`);
  const revision = (snapshot.json() as { context: { revision: number } }).context.revision;
  const body = { client_message_id: keyOf(ctx, "msg"), idempotency_key: keyOf(ctx, "send"), text: "Explain the gate timing in two lines.", mode: "ASK", context_revision: revision };
  sentAt = performance.now();
  const sends = await Promise.all([
    call(ctx.cell, ctx.recorder, actor, "POST", `/sessions/${sessionId}/messages`, { route: "POST /sessions/:id/messages", body }),
    ...(profile.duplicate_send ? [call(ctx.cell, ctx.recorder, actor, "POST", `/sessions/${sessionId}/messages`, { route: "POST /sessions/:id/messages (duplicate)", body })] : []),
  ]);
  for (const send of sends) if (send.statusCode !== 202 && send.statusCode !== 200) ctx.recorder.errors.push(`send ${send.statusCode} ${send.body.slice(0, 200)}`);
  // The turn worker drains one turn at a time, so a session may wait behind every other stream of the run.
  const waitCap = profile.timeout_ms_per_session * (streams + 1);
  await Promise.race([reconnectDue, terminal, sleep(waitCap)]);
  await first.close();
  record.first = [...first.log.sequences];
  record.gaps.push(...first.log.gaps);
  const after = record.first.length > 0 ? Math.max(...record.first) : 0;
  const second = await openViewer(ctx.cell, ctx.recorder, actor, sessionId, after, watch);
  await Promise.race([terminal, sleep(waitCap)]);
  await sleep(50);
  record.persisted = await persistedSequences(ctx, actor, sessionId);
  // Let the live tail of the last commit reach the viewer before closing it.
  for (let i = 0; i < 20 && second.log.sequences.length + record.first.length < record.persisted.length; i += 1) await sleep(25);
  await second.close();
  record.second = [...second.log.sequences];
  record.gaps.push(...second.log.gaps);
  ctx.recorder.turnTotals.push(performance.now() - sentAt);
}

async function analysisDriver(ctx: Ctx, actor: Actor, sessionId: string): Promise<void> {
  const market = ctx.profiles.profiles.ANALYSIS.market;
  const resolveResponse = await call(ctx.cell, ctx.recorder, actor, "POST", "/market-context/resolve", { route: "POST /market-context/resolve", body: {
    source_kind: market.source_kind, symbol: market.symbol, timeframe: market.timeframe,
    range: { start_inclusive_utc_ms: market.start_inclusive_utc_ms, end_exclusive_utc_ms: market.end_exclusive_utc_ms }, idempotency_key: keyOf(ctx, "bind"),
  } });
  if (resolveResponse.statusCode !== 201 && resolveResponse.statusCode !== 200) throw new Error(`resolve ${resolveResponse.statusCode} ${resolveResponse.body}`);
  const binding = resolveResponse.json() as { binding_ref: string };
  const spec = {
    question: "Full-body candles and what follows within 4 bars", kind: "EPISODES", definition_version: "episodes.v1",
    inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
    budget: DEFAULT_ANALYSIS_BUDGET, seed: null, cutoff_utc_ms: null, labels_allowed: true,
    parameters: { predicate: { feature: "body_ratio", op: ">", value: "0.8" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 },
  };
  const created = await call(ctx.cell, ctx.recorder, actor, "POST", "/analyses", { route: "POST /analyses", body: { session_id: sessionId, spec, idempotency_key: keyOf(ctx, "analysis") } });
  if (!createdOrReplayed(created, 202)) throw new Error(`analysis create ${created.statusCode} ${created.body}`);
  const analysisId = (created.json() as { analysis_id: string }).analysis_id;
  ctx.analysisIds.set(sessionId, analysisId);
  const deadline = performance.now() + ctx.profiles.profiles.ANALYSIS.timeout_ms;
  let etag: string | null = null;
  while (performance.now() < deadline) {
    const view = await call(ctx.cell, ctx.recorder, actor, "GET", `/analyses/${analysisId}`, { route: "GET /analyses/:id", etag });
    ctx.etags304.tagged += etag ? 1 : 0;
    if (etag && view.statusCode === 304) ctx.etags304.notModified += 1;
    if (view.statusCode === 200) {
      etag = String(view.headers.etag);
      const body = view.json() as { status: string };
      if (TERMINAL_ANALYSIS.has(body.status)) break;
    }
    await sleep(200);
  }
}

async function probeDriver(ctx: Ctx, actor: Actor, sessionId: string): Promise<void> {
  const profile = ctx.profiles.profiles.PROBE;
  const ready: Array<{ experimentId: string; plan: { plan_revision_id: string; execution_manifest_digest: string; nodes: Array<{ node_id: string }> } }> = [];
  for (let i = 0; i < profile.approvals_per_session; i += 1) {
    const created = await call(ctx.cell, ctx.recorder, actor, "POST", "/experiments", { route: "POST /experiments", body: {
      question: "Does the pinned RSI keep an OOS edge?", spec: probeSpec(7 + i), idempotency_key: keyOf(ctx, "xpt"), session_id: sessionId } });
    if (!createdOrReplayed(created, 201)) throw new Error(`experiment create ${created.statusCode} ${created.body}`);
    const result = created.json() as { experiment: { experiment_id: string }; plan_revision: { plan_revision_id: string; execution_manifest_digest: string; nodes: Array<{ node_id: string }> } };
    ready.push({ experimentId: result.experiment.experiment_id, plan: result.plan_revision });
    ctx.experimentIds.push(result.experiment.experiment_id);
    ctx.experimentsBySession.set(sessionId, [...(ctx.experimentsBySession.get(sessionId) ?? []), result.experiment.experiment_id]);
  }
  const bodies = ready.map((item) => ({ plan_revision_id: item.plan.plan_revision_id, execution_manifest_digest: item.plan.execution_manifest_digest,
    node_ids: item.plan.nodes.map((node) => node.node_id), consent: CONSENT, idempotency_key: keyOf(ctx, "approve") }));
  const approvals = await Promise.all([
    ...ready.map((item, index) => call(ctx.cell, ctx.recorder, actor, "POST", `/experiments/${item.experimentId}/approvals`, { route: "POST /experiments/:id/approvals", body: bodies[index] })),
    ...(profile.duplicate_click ? [call(ctx.cell, ctx.recorder, actor, "POST", `/experiments/${ready[0]!.experimentId}/approvals`, { route: "POST /experiments/:id/approvals (duplicate)", body: bodies[0] })] : []),
  ]);
  for (const approval of approvals) if (approval.statusCode !== 202 && approval.statusCode !== 200) ctx.recorder.errors.push(`approve ${approval.statusCode} ${approval.body.slice(0, 200)}`);
}

async function capacityProbe(ctx: Ctx, owner: Actor): Promise<{ status: number; code: string | null }> {
  const sessionId = await openSession(ctx, owner);
  const viewers = [];
  const route = "GET /sessions/:id/events (capacity probe)";
  for (let i = 0; i < ctx.profiles.probes.capacity.viewers_before; i += 1) viewers.push(await openViewer(ctx.cell, ctx.recorder, owner, sessionId, 0, undefined, route));
  const opened = viewers.filter((viewer) => viewer.log.status === 200).length;
  const extra = await openViewer(ctx.cell, ctx.recorder, owner, sessionId, 0, undefined, "GET /sessions/:id/events (21st viewer)");
  const result = { status: extra.log.status, code: extra.log.code };
  if (extra.log.status === 200) await extra.close();
  for (const viewer of viewers) await viewer.close();
  if (opened !== ctx.profiles.probes.capacity.viewers_before) return { status: -opened, code: "VIEWERS_NOT_OPENED" };
  return result;
}

async function isolationProbe(ctx: Ctx, reader: Actor, target: { sessionId: string; analysisId: string | null; experimentId: string | null }, foreignSessions: ReadonlySet<string>) {
  const out: LoadRecord["isolation"] = [];
  const reads: Array<[string, string]> = [
    ["GET /sessions/:id/snapshot", `/sessions/${target.sessionId}/snapshot`],
    ["GET /sessions/:id/activity", `/sessions/${target.sessionId}/activity?after_seq=0&limit=100`],
    ...(target.analysisId ? [["GET /analyses/:id", `/analyses/${target.analysisId}`] as [string, string]] : []),
    ...(target.experimentId ? [["GET /experiments/:id", `/experiments/${target.experimentId}`] as [string, string]] : []),
  ];
  for (const [route, url] of reads) {
    const response = await call(ctx.cell, ctx.recorder, reader, "GET", url, { route: `${route} (foreign)` });
    out.push({ request: `${route} (foreign)`, status: response.statusCode, foreign_ids: 0 });
  }
  const list = await call(ctx.cell, ctx.recorder, reader, "GET", `/sessions?limit=50`, { route: "GET /sessions (list)" });
  const ids = list.statusCode === 200 ? (list.json() as { items: Array<{ session_id: string }> }).items.map((item) => item.session_id) : [];
  out.push({ request: "GET /sessions (list)", status: list.statusCode, foreign_ids: ids.filter((id) => foreignSessions.has(id)).length });
  return out;
}

// ================================================================ runLoad

export interface RunLoadOptions {
  store: "memory" | "test-db";
  profile: ProfileName;
  n: number;
  /** ANALYSIS cap (AI_NATIVE_ANALYSIS_MAX_ACTIVE); MIX uses the declared analysis_cap. */
  cap?: number;
  /** IDLE window override (ms); default from the profile (default or full window). */
  windowMs?: number;
  full?: boolean;
  /** Write the result (only honoured with AI_NATIVE_LOAD_WRITE=1). */
  write?: boolean;
  /** test-db lane: the connection string of a migrated, seeded disposable database. */
  databaseUrl?: string;
  outDir?: string;
  extraInspected?: Record<string, unknown>;
}

export interface LoadResult {
  schema_version: "ai_native.load_result.v1";
  lane: Lane;
  machine: { label: string; os: string; cpus: number; node: string; python: string | null };
  profile: ProfileName;
  n: number;
  cap: number;
  assignment: Array<Exclude<ProfileName, "MIX">>;
  labels: string[];
  durations: { boot_ms: number; run_ms: number; idle_window_ms: number | null };
  distributions: Record<string, unknown>;
  invariants: ReturnType<typeof checkInvariants>;
  research_budget: { ram_gb_min: number; ram_gb_max: number; source: string; measured_peak_rss_gb: number; reading: string };
  errors: string[];
  not_run: string[];
  written_to: string | null;
}

export function machineLabel(): string {
  return process.env.AI_NATIVE_LOAD_MACHINE ?? (platform() === "darwin" ? "mac" : platform());
}

let runCounter = 0;

/** A GC handle for heap readings (test process only; no node flag or config change): null when the runtime refuses it. */
function gcHandle(): (() => void) | null {
  try {
    setFlagsFromString("--expose_gc");
    const gc = runInNewContext("gc") as unknown;
    return typeof gc === "function" ? (gc as () => void) : null;
  } catch {
    return null;
  }
}

function settledHeap(gc: (() => void) | null): number {
  gc?.();
  return process.memoryUsage().heapUsed;
}

export async function runLoad(options: RunLoadOptions): Promise<{ result: LoadResult; record: LoadRecord }> {
  const profiles = loadProfiles();
  const lane: Lane = options.store === "memory" ? "IN_PROCESS_FIXTURE_MEMORY" : "IN_PROCESS_FIXTURE_TEST_DB";
  const runTag = `${process.pid.toString(36)}${(++runCounter).toString(36)}${randomBytes(2).toString("hex")}`;
  const actors = actorsOf(profiles, runTag);
  const assignment: Array<Exclude<ProfileName, "MIX">> = options.profile === "MIX"
    ? mixAssignment(options.n, profiles.profiles.MIX.weights) : Array.from({ length: options.n }, () => options.profile as Exclude<ProfileName, "MIX">);
  const cap = options.profile === "MIX" ? profiles.profiles.MIX.analysis_cap : options.cap ?? profiles.profiles.ANALYSIS.caps[0]!;
  const pool = lane === "IN_PROCESS_FIXTURE_TEST_DB" ? new Pool({ connectionString: options.databaseUrl, max: 10 }) : null;
  const monitor = lane === "IN_PROCESS_FIXTURE_TEST_DB" ? new Pool({ connectionString: options.databaseUrl, max: 1 }) : null;
  const latency = profiles["scripted_latency.v1"];
  const bootStarted = performance.now();
  const cell = await bootCell(profiles, { lane, profile: options.profile, cap, actors, role: profiles.actors.role, latency, pool: pool ?? undefined,
    extraInspected: options.extraInspected });
  const bootMs = performance.now() - bootStarted;
  const inspector = pool ? databaseInspector(pool) : memoryInspector(cell);
  const recorder = new Recorder();
  const windowMs = options.windowMs ?? (options.full && options.profile === "IDLE" && profiles.profiles.IDLE.full_window_n.includes(options.n)
    ? profiles.profiles.IDLE.window_ms.full : profiles.profiles.IDLE.window_ms.default);
  const ctx: Ctx = { cell, recorder, profiles, runTag, full: options.full === true, windowMs, viewers: [], analysisIds: new Map(), ends: [], experimentIds: [],
    experimentsBySession: new Map(), etags304: { tagged: 0, notModified: 0 }, keySeq: 0 };
  const sampler = new Sampler(profiles.sampling.period_ms, cell.runner, monitor, pool);
  const rowsBefore = await inspector.rowCounts();
  let record: LoadRecord | null = null;
  let runMs = 0;
  try {
    sampler.start();
    const gc = gcHandle();
    const heapBeforeSessions = settledHeap(gc);
    const owned = assignment.map((profile, index) => ({ profile, actor: actors[index]! }));
    const sessionIds: string[] = [];
    for (const item of owned) sessionIds.push(await openSession(ctx, item.actor));
    const heapAfterSessions = settledHeap(gc);
    const runStarted = performance.now();
    const until = runStarted + windowMs;
    const isolationReader = actors.find((actor) => actor.workspaceId !== actors[0]!.workspaceId)!;
    const work = owned.map(async (item, index) => {
      const sessionId = sessionIds[index]!;
      try {
        if (item.profile === "IDLE") await idleDriver(ctx, item.actor, sessionId, until);
        else if (item.profile === "STREAM") await streamDriver(ctx, item.actor, sessionId, assignment.filter((name) => name === "STREAM").length);
        else if (item.profile === "ANALYSIS") await analysisDriver(ctx, item.actor, sessionId);
        else await probeDriver(ctx, item.actor, sessionId);
      } catch (error) {
        recorder.errors.push(`${item.profile} ${sessionId}: ${error instanceof Error ? error.message.slice(0, 300) : String(error)}`);
      }
    });
    // HF-V1-14 under load: a ws B actor reads a ws A session while the workload runs.
    const isolationTarget = actors[0]!.workspaceId;
    const foreign = new Set(sessionIds.filter((_, index) => actors[index]!.workspaceId === isolationTarget));
    const isolationDuring = (async () => {
      await sleep(Math.min(500, windowMs / 4));
      return isolationProbe(ctx, isolationReader, { sessionId: sessionIds[0]!, analysisId: null, experimentId: null }, foreign);
    })();
    const capacity = await capacityProbe(ctx, actors[0]!);
    await Promise.all(work);
    const isolation = await isolationDuring;
    await cell.runner.whenIdle();
    await sleep(20);
    runMs = performance.now() - runStarted;
    const heapAfterWork = settledHeap(gc);
    // Isolation after the work, with the rows the work created (analysis, experiment of a ws A session).
    const inA = (index: number) => actors[index]!.workspaceId === isolationTarget;
    const withRows = owned.findIndex((_, index) => inA(index) && (ctx.analysisIds.has(sessionIds[index]!) || ctx.experimentsBySession.has(sessionIds[index]!)));
    const aIndex = withRows >= 0 ? withRows : owned.findIndex((item, index) => inA(index) && item.profile !== "IDLE");
    const aSession = aIndex >= 0 ? sessionIds[aIndex]! : sessionIds[0]!;
    const aExperiment = ctx.experimentsBySession.get(aSession)?.[0] ?? null;
    isolation.push(...await isolationProbe(ctx, isolationReader, { sessionId: aSession, analysisId: ctx.analysisIds.get(aSession) ?? null, experimentId: aExperiment }, foreign));

    // End states (lane-neutral reads through the routes).
    const ends: SessionEnd[] = [];
    const allowances: AllowanceRecord[] = [];
    for (const [index, item] of owned.entries()) {
      const sessionId = sessionIds[index]!;
      const snapshot = await snapshotOf(ctx, item.actor, sessionId);
      const axes = snapshot.statusCode === 200 ? (snapshot.json() as { axes: { task: string | null } }).axes : { task: "UNREADABLE" };
      let analysisStatus: string | null = null;
      const analysisId = ctx.analysisIds.get(sessionId);
      if (analysisId) {
        const view = await call(cell, recorder, item.actor, "GET", `/analyses/${analysisId}`, { route: "GET /analyses/:id" });
        const body = view.json() as { status: string; attempts: Array<{ status: string; usage: { cpu_ms?: number } | null; transitions: Array<{ status: string; at_utc_ms: number }> }> };
        analysisStatus = body.status;
        for (const attempt of body.attempts) {
          const queued = attempt.transitions.find((transition) => transition.status === "QUEUED");
          const running = attempt.transitions.find((transition) => transition.status === "RUNNING");
          if (queued && running) recorder.queueWaits.push(running.at_utc_ms - queued.at_utc_ms);
        }
        const usage = await cell.analysisStore.withSystem((tx) => cell.governor.allowanceUsage(tx, sessionId));
        const measured = body.attempts.filter((attempt) => typeof attempt.usage?.cpu_ms === "number");
        allowances.push({ session_id: sessionId, analyses_used: usage.analysesUsed, attempts: body.attempts.length, cpu_ms_charged: usage.cpuMsUsed,
          cpu_ms_consumed: measured.reduce((sum, attempt) => sum + (attempt.usage!.cpu_ms as number), 0), unmeasured_attempts: body.attempts.length - measured.length });
      }
      ends.push({ session_id: sessionId, workspace_id: item.actor.workspaceId, profile: item.profile, task_state: axes.task, analysis_status: analysisStatus });
    }
    const commands = await inspector.commands();
    const users = cell.identity.usersHanded;
    const holders = Object.entries(cell.inspected).filter(([, object]) => holdsPortalUser(object, users)).map(([name]) => name);
    await sampler.stop();
    record = {
      profile: options.profile, n: options.n, cap, analysis_sessions: assignment.filter((item) => item === "ANALYSIS").length, samples: sampler.samples,
      runner_peak_inflight: cell.runner.peakInflight, sessions: ends, duplicate_user_turns: await inspector.duplicateUserTurns(), commands,
      intents: commands.map((command) => ({ client_intent_id: command.client_intent_id, runs_at_authority: cell.authority.runCount(command.client_intent_id) })),
      viewers: ctx.viewers, active_reservations: await inspector.activeReservations(), allowances, capacity, portal_user_holders: holders, isolation,
    };
    const rowsAfter = await inspector.rowCounts();
    const result = buildResult({ profiles, lane, options, cap, assignment, record, recorder, ctx, bootMs, runMs, windowMs, rowsBefore, rowsAfter,
      heap: { gc: gc !== null, before: heapBeforeSessions, afterSessions: heapAfterSessions, afterWork: heapAfterWork }, idle: assignment.includes("IDLE") });
    result.written_to = writeResult(result, options);
    return { result, record };
  } finally {
    await sampler.stop();
    await cell.close();
    await pool?.end();
    await monitor?.end();
  }
}

function buildResult(input: {
  profiles: LoadProfiles; lane: Lane; options: RunLoadOptions; cap: number; assignment: Array<Exclude<ProfileName, "MIX">>; record: LoadRecord; recorder: Recorder;
  ctx: Ctx; bootMs: number; runMs: number; windowMs: number; rowsBefore: Record<string, number>; rowsAfter: Record<string, number>;
  heap: { gc: boolean; before: number; afterSessions: number; afterWork: number }; idle: boolean;
}): LoadResult {
  const { profiles, lane, record, recorder } = input;
  const routes: Record<string, unknown> = {};
  for (const route of [...new Set(recorder.routes.map((sample) => sample.route))].sort()) {
    const samples = recorder.routes.filter((sample) => sample.route === route);
    const statuses: Record<string, number> = {};
    for (const sample of samples) statuses[String(sample.status)] = (statuses[String(sample.status)] ?? 0) + 1;
    routes[route] = { ...quantiles(samples.map((sample) => sample.ms)), statuses };
  }
  const rowsDelta: Record<string, number> = {};
  for (const key of Object.keys(input.rowsAfter).sort()) {
    const delta = (input.rowsAfter[key] ?? 0) - (input.rowsBefore[key] ?? 0);
    if (delta !== 0) rowsDelta[key] = delta;
  }
  const peakRss = Math.max(...record.samples.map((sample) => sample.rss));
  const labels = [lane, "PASS · fixture"];
  if (input.assignment.includes("STREAM")) labels.push("SCRIPTED_LATENCY", "TEST_ADAPTER");
  if (input.assignment.includes("PROBE")) labels.push("FIXTURE_RUNS");
  if (lane === "IN_PROCESS_FIXTURE_TEST_DB") labels.push("TEST_DB");
  const operations = { sessions: input.options.n, sends: recorder.routes.filter((sample) => sample.route.startsWith("POST /sessions/:id/messages")).length,
    analyses: input.ctx.analysisIds.size, experiments: input.ctx.experimentIds.length };
  return {
    schema_version: "ai_native.load_result.v1",
    lane,
    machine: { label: machineLabel(), os: `${platform()} ${release()}`, cpus: cpus().length, node: process.version, python: pythonVersion() },
    profile: input.options.profile,
    n: input.options.n,
    cap: input.cap,
    assignment: input.assignment,
    labels,
    durations: { boot_ms: Math.round(input.bootMs), run_ms: Math.round(input.runMs), idle_window_ms: input.idle ? input.windowMs : null },
    distributions: {
      label: lane,
      routes_ms: routes,
      commit_to_fanout_lag_ms: { ...quantiles(recorder.lags), label: `${lane} · created_at_utc_ms to SSE frame through app.inject` },
      ttft_ms: { ...quantiles(recorder.ttfts), label: `${lane} · SCRIPTED_LATENCY ttft 800 ms + queueing behind the turn worker` },
      turn_total_ms: { ...quantiles(recorder.turnTotals), label: `${lane} · SCRIPTED_LATENCY send to reconnect close` },
      analysis_queue_wait_ms: { ...quantiles(recorder.queueWaits), label: `${lane} · QUEUED to RUNNING per attempt (cap ${input.cap})` },
      sheds: { label: `${lane} · typed 503 "saturated; retry shortly" of a bounded store, retried by the client (S12-P15)`, total: recorder.sheds.length,
        served_on_retry: recorder.sheds.filter((row) => row.served).length, max_retries: Math.max(0, ...recorder.sheds.map((row) => row.retries)),
        by_route: Object.fromEntries([...new Set(recorder.sheds.map((row) => `${row.route} ${row.code}`))].map((k) => [k, recorder.sheds.filter((row) => `${row.route} ${row.code}` === k).length])) },
      heap: {
        label: lane,
        baseline_heap_used_bytes: record.samples[0]?.heap_used ?? null,
        peak_heap_used_bytes: Math.max(...record.samples.map((sample) => sample.heap_used)),
        peak_rss_bytes: peakRss,
        forced_gc: input.heap.gc,
        settled_heap_before_sessions_bytes: input.heap.before,
        per_session_open_heap_delta_bytes: Math.round((input.heap.afterSessions - input.heap.before) / Math.max(1, input.options.n)),
        per_session_retained_after_work_bytes: Math.round((input.heap.afterWork - input.heap.before) / Math.max(1, input.options.n)),
        note: "heapUsed after a forced GC before opening the sessions, after opening them and after the work (the IDLE window); includes the memory store rows, so it is an upper bound per session",
      },
      workers: {
        label: lane,
        cap: input.cap,
        peak_count_ps: Math.max(0, ...record.samples.map((sample) => sample.python_count)),
        peak_runner_inflight: Math.max(record.runner_peak_inflight, ...record.samples.map((sample) => sample.runner_inflight)),
        peak_worker_rss_bytes: Math.max(0, ...record.samples.map((sample) => sample.python_rss)),
        published_jobs: input.ctx.cell.runner.published,
      },
      db: lane === "IN_PROCESS_FIXTURE_TEST_DB" ? {
        label: "TEST_DB",
        peak_pg_stat_activity: Math.max(0, ...record.samples.map((sample) => sample.db_activity ?? 0)),
        peak_pool_total: Math.max(0, ...record.samples.map((sample) => sample.pool_total ?? 0)),
        peak_pool_waiting: Math.max(0, ...record.samples.map((sample) => sample.pool_waiting ?? 0)),
        note: "pg_stat_activity includes the monitor connection",
      } : null,
      rows: { label: lane, before: input.rowsBefore, after: input.rowsAfter, delta: rowsDelta, operations,
        per_operation: Object.fromEntries(Object.entries(rowsDelta).map(([key, value]) => [key, Math.round((value / Math.max(1, input.options.n)) * 100) / 100])) },
      viewers: { label: `${lane} · SSE through app.inject`, sessions: record.viewers.length,
        per_viewer: record.viewers.map((viewer) => ({ before_reconnect: viewer.first.length, after_reconnect: viewer.second.length, persisted: viewer.persisted.length })) },
      commands: { label: `${lane} · FIXTURE_RUNS scripted authority`, total: record.commands.length,
        by_state: countBy(record.commands.map((command) => `${command.state}${command.reason_code ? `:${command.reason_code}` : ""}`)),
        authority_creates: input.ctx.cell.authority.creates().length, authority_runs: input.ctx.cell.authority.runCount() },
      ratio_304: { tagged: input.ctx.etags304.tagged, not_modified: input.ctx.etags304.notModified,
        ratio: input.ctx.etags304.tagged === 0 ? null : Math.round((input.ctx.etags304.notModified / input.ctx.etags304.tagged) * 1000) / 1000 },
      samples: record.samples.length,
    },
    invariants: checkInvariants(record, profiles),
    research_budget: {
      ram_gb_min: profiles.research_budget.ram_gb_min, ram_gb_max: profiles.research_budget.ram_gb_max, source: profiles.research_budget.source,
      measured_peak_rss_gb: Math.round((peakRss / 1024 ** 3) * 1000) / 1000,
      reading: `${lane} peak RSS of the test process beside the Research budget; a fact, not a verdict`,
    },
    errors: recorder.errors.slice(0, 20),
    not_run: [
      "real model latency (BR-10)", "real QuantBT heavy runs (BR-04, BR-66)", "manual + AI contention on the Research scheduler (T089, BR-12, BR-74)",
      "SSE over a network socket (frames are read through app.inject without a socket)", "Portal login and Access JWT (identity double behind the real SessionGuard)",
    ],
    written_to: null,
  };
}

function countBy(values: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of [...values].sort()) out[value] = (out[value] ?? 0) + 1;
  return out;
}

function writeResult(result: LoadResult, options: RunLoadOptions): string | null {
  if (process.env.AI_NATIVE_LOAD_WRITE !== "1" || options.write === false) return null;
  const dir = options.outDir ?? process.env.AI_NATIVE_LOAD_OUT_DIR ?? DEFAULT_OUT_DIR;
  mkdirSync(dir, { recursive: true });
  const suffix = result.profile === "ANALYSIS" ? `-cap${result.cap}` : "";
  const path = join(dir, `${result.lane}-${result.machine.label}-${result.profile}-n${result.n}${suffix}.json`);
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
  return path;
}

// ================================================================ test-DB seed

/** Users, the two workspaces and memberships the profile declares (disposable database only). */
export async function seedLoadDatabase(pool: Pool, profiles: LoadProfiles = loadProfiles()): Promise<void> {
  const actors = actorsOf(profiles, "seed");
  for (const actor of actors) {
    await pool.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, $2, 'ACTIVE', false) ON CONFLICT DO NOTHING`, [actor.userId, profiles.actors.role]);
  }
  for (const workspace of profiles.actors.workspaces) {
    const owner = actors.find((actor) => actor.workspaceId === workspace.workspace_id)!;
    await pool.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2) ON CONFLICT DO NOTHING", [workspace.workspace_id, owner.userId]);
  }
  for (const actor of actors) {
    await pool.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER') ON CONFLICT DO NOTHING", [actor.workspaceId, actor.userId]);
  }
}
