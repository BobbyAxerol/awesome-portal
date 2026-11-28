/**
 * S9-Q2 (DX-271, HF-V1-22, `G:1908`) · flag-off and rollback proof on a
 * disposable PostgreSQL database, through the whole app (`app.inject`, no
 * socket) and a real Portal session.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Seeds with every AI Native flag on
 * (fixture runtimes): a chat session with a fixture turn and its usage receipt
 * and facts (chat, usage v2), a session whose context v1 send commits a
 * COMPACTION checkpoint (context v1), profile records with a rejected decision
 * and a retraction (profile, readout), a review attempt (reviews), a capsule
 * export (capsules), a draft with a saved revision (drafts), and experiments
 * with one ADMITTED and one OUTCOME_UNKNOWN command (experiments, dispatch);
 * analysis, preview / authoring, batch, run-cancel and provider rows need
 * market data, an upstream parse or an admitted adapter profile and stay
 * empty (their tables are digested all the same). Then reboots the app with
 * `FEATURE_AI_NATIVE=false` and with each sub-flag off alone in `config.ts`
 * order and proves: the gated routes answer the same typed 404 with and
 * without the session and nothing else does (per-flag counts equal the memory
 * spec); no row of any `ai_native.*` table is deleted, changed or added by
 * reads under any flag set; the ADMITTED and OUTCOME_UNKNOWN commands stay
 * readable unless experiments itself is off; the snapshot with the provider
 * off and the usage read with usage v2 off equal the S8-flags-off reference;
 * research reads that answer on an empty database are byte for byte the same
 * with AI Native all on, all off and never configured. Named constraints only.
 */

import "reflect-metadata";

import { randomUUID } from "node:crypto";

import { RequestMethod } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AdminService } from "../src/admin/admin.service";
import { AI_NATIVE_CONTROLLERS } from "../src/ai-native/ai-native.module";
import { AiNativeCapsulesRepository } from "../src/ai-native/capsules/capsules.repository";
import { AiNativeCapsulesService } from "../src/ai-native/capsules/capsules.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import type { AiNativeReviewEvidenceRead } from "../src/ai-native/memory/memory.contract";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import { AiNativeReviewsService } from "../src/ai-native/memory/reviews.service";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { createControlApiApp } from "../src/app";
import { Argon2CredentialService } from "../src/auth/argon";
import { AuthService } from "../src/auth/auth.service";
import { buildPool } from "../src/db/pool";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { migrateTestDatabase, testConfig } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_flagoff_${randomUUID().replaceAll("-", "")}`;
const RUN = `rrun_${"6".repeat(32)}`;
const REV = `p13r1_${"c".repeat(64)}`;
const ALPHA = "a-flagoff-db";
let keySeq = 0;
const key = () => `flagoff-db-key-${String(++keySeq).padStart(6, "0")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

// ---------------------------------------------------------------- flags (same order and matrix as ai-native-flag-off.spec.ts)

const FLAGS = [
  "FEATURE_AI_NATIVE", "FEATURE_AI_NATIVE_FIXTURE_BRIDGE", "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE", "FEATURE_AI_NATIVE_ANALYSIS",
  "FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER", "FEATURE_AI_NATIVE_DRAFTS", "FEATURE_AI_NATIVE_PREVIEW", "FEATURE_AI_NATIVE_AUTHORING",
  "FEATURE_AI_NATIVE_EXPERIMENTS", "FEATURE_AI_NATIVE_DISPATCH", "FEATURE_AI_NATIVE_FIXTURE_RUNS", "FEATURE_AI_NATIVE_BATCH",
  "FEATURE_AI_NATIVE_RUN_CANCEL", "FEATURE_AI_NATIVE_READOUT", "FEATURE_AI_NATIVE_REVIEWS", "FEATURE_AI_NATIVE_CONTEXT_V1",
  "FEATURE_AI_NATIVE_CAPSULES", "FEATURE_AI_NATIVE_PROVIDER", "FEATURE_AI_NATIVE_PROVIDER_ADAPTER", "FEATURE_AI_NATIVE_USAGE_V2",
  /* S11-B4 */ "FEATURE_AI_NATIVE_BRANCHES", "FEATURE_AI_NATIVE_CAPSULE_IMPORT",
] as const;
type Flag = (typeof FLAGS)[number];
type Flags = Record<Flag, "true" | "false">;
const ALL_ON = Object.fromEntries(FLAGS.map((flag) => [flag, flag === "FEATURE_AI_NATIVE_PROVIDER_ADAPTER" ? "false" : "true"])) as Flags;
const ALL_OFF = Object.fromEntries(FLAGS.map((flag) => [flag, "false"])) as Flags;
/** The S8 flags off with everything else on: the S7 reference for the snapshot and usage reads. */
const S7_REFERENCE: Flags = { ...ALL_ON, FEATURE_AI_NATIVE_PROVIDER: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false", FEATURE_AI_NATIVE_USAGE_V2: "false" };
const ADAPTER_ROW = "FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true (fixture bridge off)";

function matrix(): Array<{ label: string; flags: Flags }> {
  const rows = [{ label: "ALL_ON", flags: { ...ALL_ON } }];
  for (const flag of FLAGS) {
    rows.push(flag === "FEATURE_AI_NATIVE_PROVIDER_ADAPTER"
      ? { label: ADAPTER_ROW, flags: { ...ALL_ON, FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true" } }
      : { label: `${flag}=false`, flags: { ...ALL_ON, [flag]: "false" } });
  }
  return rows;
}

/** Gated route counts per boot, proven route by route in the memory spec (`ai-native-flag-off.spec.ts`). */
const GATED_COUNTS: Record<string, number> = {
  "ALL_ON": 0, "FEATURE_AI_NATIVE=false": 107 /* A4-D ops workers read; A3 W2D full verification record; A3-G run origins (the availability read is not gated); A3 U-R3 registered source read; S10; S11 B1 3 + B4 9 + B5 1; S11-E1 ops metrics 1; S11-F1 brief 2 + baseline 1; S12-P2A runner status, Loop Map summary, interaction cancel 3; S12-P2B preferences 2 */, "FEATURE_AI_NATIVE_FIXTURE_BRIDGE=false": 0, "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE=false": 0,
  "FEATURE_AI_NATIVE_ANALYSIS=false": 11 /* S10-B1 cancel */, "FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=false": 0, "FEATURE_AI_NATIVE_DRAFTS=false": 23 /* S11-B1; A3 U-R3 registered source read */,
  "FEATURE_AI_NATIVE_PREVIEW=false": 3, "FEATURE_AI_NATIVE_AUTHORING=false": 6 /* S11-B1 */, "FEATURE_AI_NATIVE_EXPERIMENTS=false": 19 /* S11-B5; S12-P2A runner status; A3-G run origins; A3 W2D full verification record */, "FEATURE_AI_NATIVE_DISPATCH=false": 5 /* S11-B5; S12-P2A runner status */,
  "FEATURE_AI_NATIVE_FIXTURE_RUNS=false": 0, "FEATURE_AI_NATIVE_BATCH=false": 7 /* S11-B5; S12-P2A runner status */, "FEATURE_AI_NATIVE_RUN_CANCEL=false": 1, "FEATURE_AI_NATIVE_READOUT=false": 16 /* S10-B2; S11-B4 capsules; S11-F1 baseline */,
  "FEATURE_AI_NATIVE_REVIEWS=false": 2, "FEATURE_AI_NATIVE_CONTEXT_V1=false": 7 /* S10-B1 selection; S11-B4 branches, scope; S11-F1 brief */, "FEATURE_AI_NATIVE_CAPSULES=false": 6 /* S11-B4 */, "FEATURE_AI_NATIVE_PROVIDER=false": 5,
  [ADAPTER_ROW]: 0, "FEATURE_AI_NATIVE_USAGE_V2=false": 2 /* S11-B4 totals */,
  "FEATURE_AI_NATIVE_BRANCHES=false": 2, "FEATURE_AI_NATIVE_CAPSULE_IMPORT=false": 2, // S11-B4
};

/**
 * Held the same in every boot, so a research read can only differ through AI
 * Native: the run library on, and the two upstream origins pointed at a name
 * that never resolves (RFC 2606 `.invalid`), so no read can reach a live
 * service on the test cell (DX-266).
 */
const RESEARCH_SAME = { FEATURE_RESEARCH_RUN_LIBRARY: "true", PORTAL_API_BASE_URL: "http://portal-api.invalid", PLANNING_API_BASE_URL: "http://planning-api.invalid" };

// ---------------------------------------------------------------- routes (from the mounted controllers)

interface Route { method: "GET" | "POST" | "PATCH"; pattern: string }

function routes(): Route[] {
  const verbs: Partial<Record<RequestMethod, Route["method"]>> = { [RequestMethod.GET]: "GET", [RequestMethod.POST]: "POST", [RequestMethod.PATCH]: "PATCH" };
  const out: Route[] = [];
  for (const controller of AI_NATIVE_CONTROLLERS) {
    const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? "");
    const seen = new Set<string>();
    for (let proto = controller.prototype as object | null; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto) as object | null) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = Object.getOwnPropertyDescriptor(proto, name)?.value as unknown;
        if (name === "constructor" || seen.has(name) || typeof handler !== "function") continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        const verb = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (path === undefined || verb === undefined || !verbs[verb]) continue;
        seen.add(name);
        const parts = [base, path].map((part) => part.replace(/^\/+|\/+$/g, "")).filter((part) => part.length > 0);
        out.push({ method: verbs[verb]!, pattern: `/${parts.join("/")}` });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- experiments seed (the S5 DB spec inputs)

const XPT_ALPHA = { alpha_id: "a_flagoff_db_imported", alpha_version_id: "av_flagoff_db_imported_1_0_0" };
const probeSpec = (seed: number): x.AiNativeProbeSpecInput => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...XPT_ALPHA, digest: `sha256:${"c".repeat(64)}` },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  windows: {
    is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
    oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
    holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
  },
  pins: { rsi_length: 14 }, random_seed: seed, baseline_run_id: null,
});
const facts: CompileFacts = {
  source: { kind: "REGISTERED", ...XPT_ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
};
const experimentsConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as ExperimentsConfig;
const memoryConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
  FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8, FEATURE_AI_NATIVE_CAPSULES: "true", AI_NATIVE_CAPSULE_MAX_REFS: 64,
};
const findings: AiNativeFindingCheckPort = {
  async checkValues() {
    return [];
  },
  async evidenceRead(_scope, runIds): Promise<AiNativeReviewEvidenceRead[]> {
    return runIds.map((runId) => ({ run_id: runId, revision: REV, readiness: "COMPLETE", availability_state: "AVAILABLE" }));
  },
};

class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

// ---------------------------------------------------------------- helpers

function cookies(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers["set-cookie"];
  return (Array.isArray(raw) ? raw : [raw]).filter((value): value is string => typeof value === "string").map((value) => value.split(";")[0]).join("; ");
}

function csrfCookie(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers["set-cookie"];
  const value = (Array.isArray(raw) ? raw : [raw]).find((item): item is string => typeof item === "string" && item.startsWith("__Host-portal_csrf="));
  if (!value) throw new Error("csrf cookie missing");
  return value.split(";")[0].split("=")[1]!;
}

type Digests = Record<string, string[]>;

/** Every row of every ai_native table as text, sorted (the database is small and disposable). */
async function rowsByTable(database: Pool): Promise<Digests> {
  const tables = (await database.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'ai_native' AND table_type = 'BASE TABLE'`)).rows.map((row) => row.table_name).sort();
  const out: Digests = {};
  for (const table of tables) {
    const result = await database.query<{ row: string }>(`SELECT t::text AS row FROM ai_native."${table.replaceAll('"', '""')}" t`);
    out[table] = result.rows.map((row) => row.row).sort();
  }
  return out;
}

/** Rows of `before` missing from `after` (deleted or changed) and rows of `after` not in `before` (added), per table. */
function rowDiff(before: Digests, after: Digests): { lost: string[]; added: string[] } {
  const lost: string[] = [];
  const added: string[] = [];
  for (const table of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = new Set(before[table] ?? []);
    const now = new Set(after[table] ?? []);
    const gone = [...was].filter((row) => !now.has(row)).length;
    const extra = [...now].filter((row) => !was.has(row)).length;
    if (gone > 0) lost.push(`${table}: ${gone}`);
    if (extra > 0) added.push(`${table}: ${extra}`);
  }
  return { lost, added };
}

const READ_TIME_KEYS = new Set(["as_of_utc_ms", "server_time_utc_ms", "observed_at_utc_ms"]);

/** A read body with the read-time instants blanked (stored instants are kept). */
function stableBody(body: string): string {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([name, nested]) => [name, READ_TIME_KEYS.has(name) ? "<t>" : walk(nested)]));
    }
    return value;
  };
  return JSON.stringify(walk(JSON.parse(body)));
}

describe.skipIf(!baseUrl)("AI Native S9-Q2 · flag-off and rollback on disposable PostgreSQL (DX-271)", () => {
  let seedPool: Pool;
  let current: { app: NestFastifyApplication; pool: Pool; label: string } | null = null;
  const actor = { userId: "", username: "flagoff-owner", cookie: "", csrf: "", workspaceId: "" };
  const seeded = { chat: "", compaction: "", review: "", capsule: "", draft: "", admitted: "", unknown: "" };
  let seedRows: Digests;

  async function boot(label: string, flags: Flags): Promise<NestFastifyApplication> {
    await shutdown();
    const config = testConfig({ DATABASE_URL: databaseUrlFor(databaseName), AUTH_MODE: "dev", ...RESEARCH_SAME, ...flags });
    // Same pool as setupApp (test/harness.ts:670): buildPool sets the finite checkout timeout PendingControlStore requires.
    const pool = buildPool(config.DATABASE_URL);
    const app = await createControlApiApp(config, pool);
    current = { app, pool, label };
    return app;
  }

  async function shutdown(): Promise<void> {
    if (!current) return;
    const { app, pool } = current;
    current = null;
    await app.close();
    await pool.end();
  }

  async function raw(app: NestFastifyApplication, method: string, url: string, headers: Record<string, string> = {}, payload?: unknown) {
    const all = { "x-request-id": "req-flagoff-db", ...headers } as Record<string, string>;
    if (method !== "GET" && !("origin" in all)) all.origin = testConfig().PORTAL_PUBLIC_ORIGIN;
    return app.getHttpAdapter().getInstance().inject({ method: method as "GET", url, headers: all, payload: payload as never });
  }

  const authed = (extra: Record<string, string> = {}) => ({ cookie: actor.cookie, "x-dev-access-email": `${actor.username}@azdag.com`, ...extra });

  async function createActor(app: NestFastifyApplication): Promise<void> {
    const config = testConfig({ DATABASE_URL: databaseUrlFor(databaseName), AUTH_MODE: "dev" });
    const auth = new AuthService(seedPool, config, new Argon2CredentialService({
      memoryKib: config.ARGON2_MEMORY_KIB, iterations: config.ARGON2_ITERATIONS, parallelism: config.ARGON2_PARALLELISM,
    }));
    const admin = new AdminService(seedPool, config, auth);
    await admin.createUser({ username: actor.username, displayName: actor.username, role: "USER" });
    const user = await auth.users.findByUsername(actor.username);
    if (!user) throw new Error("test user was not created");
    actor.userId = user.userId;
    const { activationToken } = await admin.resetCredential(user.userId);
    const email = { "x-dev-access-email": `${actor.username}@azdag.com` };
    const activated = await raw(app, "POST", "/api/auth/login", email, { username: actor.username, credential: activationToken });
    const password = `Cobalt-River-${actor.username}-S9Q2!`;
    const changed = await raw(app, "POST", "/api/auth/change-password", { ...email, cookie: cookies(activated), "x-portal-csrf": csrfCookie(activated) },
      { current_password: activationToken, new_password: password });
    expect(changed.statusCode).toBe(201);
    const loggedIn = await raw(app, "POST", "/api/auth/login", email, { username: actor.username, credential: password });
    actor.cookie = cookies(loggedIn);
    actor.csrf = csrfCookie(loggedIn);
    actor.workspaceId = (await raw(app, "GET", "/api/workspaces", authed())).json().workspaces[0]!.workspace_id;
  }

  async function seed(app: NestFastifyApplication): Promise<void> {
    const scope = { actorUserId: actor.userId };
    const WS = actor.workspaceId;
    const mutation = authed({ "x-portal-csrf": actor.csrf });
    const clock = new StepClock();
    const sessionRepository = new AiNativeSessionRepository(seedPool);
    const profileRepository = new AiNativeProfileRepository(seedPool);
    const experimentsRepository = new AiNativeExperimentsRepository(seedPool);

    // Chat + usage v2: the real app path (fixture bridge, usage v2 on), drained by the app's own worker.
    const chat = await raw(app, "POST", "/api/v1/quantbt/ai-native/sessions", mutation, { workspace_id: WS, mode: "ASK", idempotency_key: key() });
    expect(chat.statusCode, chat.body).toBe(201);
    seeded.chat = chat.json().session.session_id;
    const sent = await raw(app, "POST", `/api/v1/quantbt/ai-native/sessions/${seeded.chat}/messages`, mutation,
      { client_message_id: key(), idempotency_key: key(), text: "fixture:reconnect", mode: "ASK", context_revision: 1 });
    expect(sent.statusCode, sent.body).toBe(202);

    // Context v1: twelve completed CHAT tasks (the S7 context DB spec seed), then one send through the app commits a COMPACTION checkpoint.
    const compaction = await raw(app, "POST", "/api/v1/quantbt/ai-native/sessions", mutation, { workspace_id: WS, mode: "ASK", idempotency_key: key() });
    expect(compaction.statusCode, compaction.body).toBe(201);
    seeded.compaction = compaction.json().session.session_id;
    await sessionRepository.withSystem(async (tx) => {
      const context = (await tx.getContext(seeded.compaction, 1))!;
      for (let index = 0; index < 12; index += 1) {
        const at = clock.t - 1_000_000 + index * 10;
        const taskId = newAiNativeId("tsk");
        await tx.insertTask({ task_id: taskId, session_id: seeded.compaction, kind: "CHAT", state: "COMPLETED", state_reason: null,
          binding: { context_revision: 1, context_manifest_id: context.context_manifest_ref, mode: "ASK", pinned_refs: [] },
          created_by: actor.userId, created_at: at, updated_at: at, stopped_at: null });
        for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
          const turnId = newAiNativeId("trn");
          await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: seeded.compaction, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
            text: `${role} ${index} `.padEnd(2_000, "x"), context_manifest_ref: context.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
        }
      }
    });
    const long = await raw(app, "POST", `/api/v1/quantbt/ai-native/sessions/${seeded.compaction}/messages`, mutation,
      { client_message_id: key(), idempotency_key: key(), text: "long history", mode: "ASK", context_revision: 1 });
    expect(long.statusCode, long.body).toBe(202);
    // Let the app's own worker finish both fixture turns, so the seed is at rest before the digest.
    const worker = app.get(AiNativeTurnWorker);
    for (let round = 0; round < 50; round += 1) {
      await worker.drain();
      const pending = await seedPool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_native.turn_attempts
        WHERE status IN ('PENDING', 'STREAMING', 'AWAITING_TOOL_RESULTS') AND turn_id IN (SELECT turn_id FROM ai_native.turns WHERE session_id = ANY($1::text[]))`,
      [[seeded.chat, seeded.compaction]]);
      if (pending.rows[0].n === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    // Profile + readout (147, 153): an observation, a rejected decision, a retracted note.
    const profiles = new AiNativeProfileService(profileRepository, clock, undefined, memoryConfig as never, findings);
    const observationRefs = () => [{ operation_id: "researchEvidenceHubGetV1" as const, ref: { run_id: RUN, lane: "HISTORICAL" as const }, receipt_read_at_utc_ms: 1_790_500_000_000 }];
    await profiles.createObservation(scope, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "kept with every flag off", value: null, method: null,
      scope: { lane: "HISTORICAL", window: "w1", fold: null }, refs: observationRefs() });
    const decision = await profiles.createDecision(scope, WS, { alpha_id: ALPHA, decision: "PAUSE", rationale: "wait for evidence", refs: [], assessment_ids: [] });
    await profiles.rejectDecision(scope, WS, decision.record_id, { reason: "edit instead", idempotency_key: key() });
    const note = await profiles.createObservation(scope, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "a duplicate note", value: null, method: null,
      scope: { lane: "HISTORICAL", window: "w1", fold: null }, refs: observationRefs() });
    await profiles.retractRecord(scope, WS, note.record_id, { reason: "duplicate", idempotency_key: key() });

    // Reviews (153): one review attempt on a BUILD session.
    const memory = new AiNativeMemoryRepository(seedPool, sessionRepository, profileRepository, experimentsRepository);
    const reviews = new AiNativeReviewsService(memory, clock, findings, null, null, memoryConfig as never);
    // Sessions with initial refs are created at the service level, as the S7 DB specs do.
    const sessions = new AiNativeSessionService(sessionRepository, new AiNativeEventsFanout(), clock);
    const reviewSession = await sessions.create(scope, { workspace_id: WS, mode: "BUILD",
      initial_context: { refs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }] }, idempotency_key: key() }, WS);
    seeded.review = (await reviews.request(scope, WS, { session_id: reviewSession.session.session_id, scope: { run_ids: [RUN] }, idempotency_key: key() })).review_id;

    // Capsules (154): one refs-only export.
    const capsules = new AiNativeCapsulesService(new AiNativeCapsulesRepository(seedPool, sessionRepository, profileRepository, experimentsRepository), clock, memoryConfig as never);
    const capsuleSession = await sessions.create(scope, { workspace_id: WS, mode: "ASK", initial_context: { refs: [{ ref_kind: "RUN", ref: RUN }] }, idempotency_key: key() }, WS);
    seeded.capsule = (await capsules.create(scope, WS, { session_id: capsuleSession.session.session_id,
      selection: { alpha_id: ALPHA, experiment_ids: [], run_ids: [RUN], record_ids: [], include_decisions: false }, target: "WORKSPACE_DOWNLOAD", idempotency_key: key() })).capsule_id;

    // Drafts (149): a draft with one saved revision.
    const drafts = new AiNativeDraftsService(new AiNativeDraftsRepository(seedPool), clock, { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "true" },
      new AiNativeDraftTemplates());
    const draftScope = { actorUserId: actor.userId, workspaceId: WS };
    const { draft } = await drafts.create(draftScope, { origin: { kind: "BLANK" }, idempotency_key: key() });
    await drafts.saveRevision(draftScope, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: "a\nb\n", idempotency_key: key() });
    seeded.draft = draft.draft_id;

    // Experiments + dispatch (151): two approved commands, then ADMITTED (a linked run) and OUTCOME_UNKNOWN (a sent attempt with no answer).
    const user = { ...w1Admin, userId: actor.userId } as PortalUser;
    const experiments = new AiNativeExperimentsService(experimentsRepository, clock, experimentsConfig, { facts: async () => facts } as never);
    const readyCommand = async (seed: number) => {
      const { result } = await experiments.create(user, draftScope, { question: `flag-off command ${seed}`, spec: probeSpec(seed), idempotency_key: key() });
      const plan = result.plan_revision!;
      expect(plan.compilation_status).toBe("READY_TO_APPROVE");
      const { receipt } = await experiments.approve(user, draftScope, result.experiment.experiment_id, {
        plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
        consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
      } as x.AiNativeApprovalCreateRequest, `req-${key()}`);
      return receipt.command.command_id as string;
    };
    seeded.admitted = await readyCommand(7);
    await seedPool.query(`INSERT INTO ai_native.command_states
      (command_id, workspace_id, seq, state, reason_code, run_id, link_verified, retry_after_seconds, fencing_token, attempt_id, actor_user_id, at_utc_ms)
      VALUES ($1, $2, 2, 'ADMITTED', NULL, $3, false, NULL, 1, NULL, $4, $5)`, [seeded.admitted, WS, RUN, actor.userId, Date.now()]);
    seeded.unknown = await readyCommand(8);
    const attemptId = newAiNativeId("dsa");
    await seedPool.query(`INSERT INTO ai_native.dispatch_attempts (attempt_id, command_id, workspace_id, ordinal, kind, fencing_token, preflight_token, sent_at_utc_ms,
      actor_user_id, created_at_utc_ms) VALUES ($1, $2, $3, 1, 'SUBMIT', 1, 'rpft_s9q2_0001', $4, $5, $4)`, [attemptId, seeded.unknown, WS, Date.now(), actor.userId]);
    await seedPool.query(`INSERT INTO ai_native.dispatch_attempt_outcomes (attempt_id, command_id, workspace_id, late, outcome, native_status, native_code, native_message,
      upstream_body, retry_after_seconds, run_id, replayed, fencing_token, at_utc_ms) VALUES ($1, $2, $3, false, 'OUTCOME_UNKNOWN', NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, $4)`,
    [attemptId, seeded.unknown, WS, Date.now()]);
    await seedPool.query(`INSERT INTO ai_native.command_states
      (command_id, workspace_id, seq, state, reason_code, run_id, link_verified, retry_after_seconds, fencing_token, attempt_id, actor_user_id, at_utc_ms)
      VALUES ($1, $2, 2, 'OUTCOME_UNKNOWN', 'DISPATCH_TIMEOUT', NULL, false, NULL, 1, $3, $4, $5)`, [seeded.unknown, WS, attemptId, actor.userId, Date.now()]);
  }

  /** A non-gated GET url with the seeded ids where the route names one; the SSE stream is never opened (it does not end). */
  function readUrl(route: Route): string {
    const ids: Record<string, string> = {
      sessionId: seeded.chat, reviewId: seeded.review, capsuleId: seeded.capsule, draftId: seeded.draft, commandId: seeded.admitted, alphaId: ALPHA,
    };
    return route.pattern.replace(/:([A-Za-z]+)/g, (_, param: string) => ids[param] ?? `${param.replace(/Id$/, "").toLowerCase()}_aaaaaaaaaaaaaaaaaaaa`);
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    seedPool = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    const app = await boot("ALL_ON (seed)", ALL_ON);
    await createActor(app);
    await seed(app);
    await shutdown();
    seedRows = await rowsByTable(seedPool);
  }, 240_000);

  afterAll(async () => {
    await shutdown();
    await seedPool?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("seeds rows for every seeded capability with all flags on", () => {
    const filled = Object.entries(seedRows).filter(([, rows]) => rows.length > 0).map(([table]) => table);
    for (const table of ["sessions", "tasks", "turns", "turn_attempts", "events", "usage_receipts", "usage_receipt_facts", "checkpoints", "profile_records",
      "decision_states", "record_retractions", "review_attempts", "capsule_exports", "drafts", "draft_revisions", "experiments", "plan_revisions", "approvals",
      "dispatch_commands", "command_states", "dispatch_attempts", "dispatch_attempt_outcomes"]) {
      expect(filled, table).toContain(table);
    }
  });

  it("gates exactly the expected routes per boot with and without the session, and no read under any flag set deletes, changes or adds a row", async () => {
    const all = routes();
    expect(all).toHaveLength(108); // A4-D + 1 (ops workers read); A3 W2D + 1 (full verification record); A3-G + 2 (availability, run origins); A3 U-R3 + 1 (registered source read); S12-P2A + 3 (runner status, Loop Map summary, interaction cancel); S12-P2B + 2 (preferences read / save); S11-F1 + 3 (brief read / save, baseline comparability); S11-E1 + 1 (ops metrics read); S10-B1 + 2 (cancel, selection), S10-B2 + 3 (accept, core entries, core approve); S11 B1 + 3, B4 + 9, B5 + 1
    const lost: string[] = [];
    const added: string[] = [];
    const gatedCounts: Record<string, number> = {};
    for (const row of matrix()) {
      const app = await boot(row.label, row.flags);
      let gated = 0;
      for (const route of all) {
        const dummy = route.pattern.replace(/:([A-Za-z]+)/g, (_, param: string) => `${param.replace(/Id$/, "").toLowerCase()}_aaaaaaaaaaaaaaaaaaaa`);
        const anonymous = await raw(app, route.method, dummy, {}, route.method === "GET" ? undefined : {});
        const code = anonymous.statusCode === 404 ? (anonymous.json() as { error?: { code?: string } }).error?.code ?? "" : "";
        const label = `${row.label} · ${route.method} ${route.pattern}`;
        if (/_NOT_ENABLED$/.test(code)) {
          gated += 1;
          const signed = await raw(app, route.method, dummy, authed({ "x-portal-csrf": actor.csrf }), route.method === "GET" ? undefined : {});
          expect(signed.statusCode, label).toBe(404);
          expect(signed.body, label).toBe(anonymous.body);
        } else if (route.method === "GET" && !route.pattern.endsWith("/events")) {
          const signed = await raw(app, "GET", readUrl(route), authed());
          const signedCode = signed.statusCode === 404 ? (signed.json() as { error?: { code?: string } }).error?.code ?? "" : "";
          expect(signedCode, label).not.toMatch(/_NOT_ENABLED$/);
          expect(signed.statusCode, `${label}: ${signed.body.slice(0, 200)}`).not.toBe(500);
        }
      }
      gatedCounts[row.label] = gated;
      await shutdown();
      const diff = rowDiff(seedRows, await rowsByTable(seedPool));
      lost.push(...diff.lost.map((item) => `${row.label} · ${item}`));
      added.push(...diff.added.map((item) => `${row.label} · ${item}`));
    }
    expect(lost, "rows deleted or changed while a flag was off").toEqual([]);
    expect(added, "rows written by reads while a flag was off").toEqual([]);
    expect(gatedCounts).toEqual(GATED_COUNTS);
  }, 600_000);

  it("keeps the ADMITTED and OUTCOME_UNKNOWN commands readable with dispatch, batch, run-cancel or fixture runs off; only experiments off hides them (rows kept)", async () => {
    for (const [label, flags] of [["ALL_ON", ALL_ON], ["dispatch off", { ...ALL_ON, FEATURE_AI_NATIVE_DISPATCH: "false" }], ["batch off", { ...ALL_ON, FEATURE_AI_NATIVE_BATCH: "false" }],
      ["run-cancel off", { ...ALL_ON, FEATURE_AI_NATIVE_RUN_CANCEL: "false" }], ["fixture runs off", { ...ALL_ON, FEATURE_AI_NATIVE_FIXTURE_RUNS: "false" }],
      ["dispatch + batch + run-cancel off", { ...ALL_ON, FEATURE_AI_NATIVE_DISPATCH: "false", FEATURE_AI_NATIVE_BATCH: "false", FEATURE_AI_NATIVE_RUN_CANCEL: "false" }]] as const) {
      const app = await boot(label, flags as Flags);
      for (const [commandId, state] of [[seeded.admitted, "ADMITTED"], [seeded.unknown, "OUTCOME_UNKNOWN"]] as const) {
        const read = await raw(app, "GET", `/api/v1/quantbt/ai-native/commands/${commandId}`, authed());
        expect(read.statusCode, `${label} ${state}: ${read.body.slice(0, 200)}`).toBe(200);
        expect((read.json() as { state: string }).state, `${label} ${state}`).toBe(state);
      }
    }
    const app = await boot("experiments off", { ...ALL_ON, FEATURE_AI_NATIVE_EXPERIMENTS: "false" });
    const hidden = await raw(app, "GET", `/api/v1/quantbt/ai-native/commands/${seeded.admitted}`, authed());
    expect(hidden.statusCode).toBe(404);
    expect((hidden.json() as { error: { code: string } }).error.code).toBe("AI_NATIVE_EXPERIMENTS_NOT_ENABLED");
    await shutdown();
    const states = await seedPool.query<{ state: string }>(`SELECT DISTINCT ON (command_id) state FROM ai_native.command_states
      WHERE command_id = ANY($1::text[]) ORDER BY command_id, seq DESC`, [[seeded.admitted, seeded.unknown]]);
    expect(states.rows.map((row) => row.state).sort()).toEqual(["ADMITTED", "OUTCOME_UNKNOWN"]);
    const diff = rowDiff(seedRows, await rowsByTable(seedPool));
    expect(diff.lost).toEqual([]);
  }, 240_000);

  it("answers the snapshot with the provider off and the usage read with usage v2 off exactly as the S8-flags-off reference", async () => {
    const read = async (label: string, flags: Flags) => {
      const app = await boot(label, flags);
      const snapshot = await raw(app, "GET", `/api/v1/quantbt/ai-native/sessions/${seeded.chat}/snapshot`, authed());
      const usage = await raw(app, "GET", `/api/v1/quantbt/ai-native/sessions/${seeded.chat}/usage`, authed());
      expect(snapshot.statusCode, `${label} snapshot`).toBe(200);
      expect(usage.statusCode, `${label} usage`).toBe(200);
      return { snapshot: stableBody(snapshot.body), usage: stableBody(usage.body), usageTag: String(usage.headers.etag ?? "").replace(/[0-9a-f]{16,}/g, "<d>") };
    };
    const reference = await read("S7 reference", S7_REFERENCE);
    const providerOff = await read("provider off", { ...ALL_ON, FEATURE_AI_NATIVE_PROVIDER: "false" });
    const usageOff = await read("usage v2 off", { ...ALL_ON, FEATURE_AI_NATIVE_USAGE_V2: "false" });
    const allOn = await read("all on", ALL_ON);
    await shutdown();
    expect(providerOff.snapshot).toBe(reference.snapshot);
    expect(usageOff.usage).toBe(reference.usage);
    expect(usageOff.usageTag).toBe(reference.usageTag);
    expect(reference.snapshot).not.toMatch(/"provider"/);
    expect(reference.usage).not.toMatch(/"cost"|"metrics"|"facts"/);
    // With the flags on the reads do change (the comparison is not vacuous).
    expect(allOn.usage).not.toBe(reference.usage);
  }, 240_000);

  it("answers research and core reads byte for byte the same with AI Native all on, all off and never configured", async () => {
    const urls = ["/api/v1/research/journey", "/api/v1/quantbt/runs", `/api/v1/quantbt/runs/${RUN}/evidence`, "/api/workspaces"];
    const answers: Record<string, string[]> = {};
    for (const [label, flags] of [["all on", ALL_ON], ["global off", { ...ALL_ON, FEATURE_AI_NATIVE: "false" }], ["never configured", ALL_OFF]] as const) {
      const app = await boot(label, flags as Flags);
      for (const url of urls) {
        const response = await raw(app, "GET", url, authed());
        (answers[url] ??= []).push(JSON.stringify({ status: response.statusCode, type: response.headers["content-type"], body: String(response.headers["content-type"] ?? "").includes("json") ? stableBody(response.body) : response.body }));
      }
    }
    await shutdown();
    for (const url of urls) {
      expect(answers[url][1], url).toBe(answers[url][0]);
      expect(answers[url][2], url).toBe(answers[url][0]);
    }
    expect(JSON.parse(answers["/api/v1/research/journey"][0]).status).toBe(200);
    expect(JSON.parse(answers["/api/v1/quantbt/runs"][0]).status).toBe(200);
  }, 240_000);
});
