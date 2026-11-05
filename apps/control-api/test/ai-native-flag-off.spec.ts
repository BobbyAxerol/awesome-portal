/**
 * S9-Q2 (DX-271, HF-V1-22, Q-07) · flag-off and rollback proof without a
 * database.
 *
 * Boots the whole control-api app (Fastify `app.inject`, no socket) once with
 * every AI Native flag on, once with `FEATURE_AI_NATIVE=false`, and once with
 * each sub-flag off alone in the `config.ts` order; the pool points at a closed
 * port and counts every `connect` / `query` made inside a request. Proves: the
 * route table never changes with a flag (gating is by guard only); exactly the
 * routes whose guard chain names the flag answer its typed 404 with the neutral
 * message, before the session guard and without touching the database, while
 * every other AI Native route still reaches the session guard (401) or the
 * worker principal check (403); commands stay readable and reconcilable with
 * dispatch, batch or run-cancel off (`G:1908`); research routes answer byte
 * for byte the same with AI Native on and off; the boot refusals of
 * `config.ts:634-638`; the S7 snapshot, usage read and activity byte for byte
 * with `FEATURE_AI_NATIVE_PROVIDER` and `FEATURE_AI_NATIVE_USAGE_V2` off. Row
 * digests on PostgreSQL are the `.db.spec.ts` half. It never edits a flag
 * default and never starts a listener.
 */

import "reflect-metadata";

import { RequestMethod } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createControlApiApp } from "../src/app";
import { AI_NATIVE_CONTROLLERS } from "../src/ai-native/ai-native.module";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { ACTOR_A, StepClock, usageHarness, WS_A } from "./ai-native-benchmark.harness";
import { testConfig } from "./harness";

const CLOSED_DB = "postgres://nobody:nothing@127.0.0.1:1/none";

/** The 22 AI Native flags in `config.ts` order (asserted against the parsed config below; S11-B4 appends BRANCHES and CAPSULE_IMPORT). */
const AI_NATIVE_FLAGS = [
  "FEATURE_AI_NATIVE",
  "FEATURE_AI_NATIVE_FIXTURE_BRIDGE",
  "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE",
  "FEATURE_AI_NATIVE_ANALYSIS",
  "FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER",
  "FEATURE_AI_NATIVE_DRAFTS",
  "FEATURE_AI_NATIVE_PREVIEW",
  "FEATURE_AI_NATIVE_AUTHORING",
  "FEATURE_AI_NATIVE_EXPERIMENTS",
  "FEATURE_AI_NATIVE_DISPATCH",
  "FEATURE_AI_NATIVE_FIXTURE_RUNS",
  "FEATURE_AI_NATIVE_BATCH",
  "FEATURE_AI_NATIVE_RUN_CANCEL",
  "FEATURE_AI_NATIVE_READOUT",
  "FEATURE_AI_NATIVE_REVIEWS",
  "FEATURE_AI_NATIVE_CONTEXT_V1",
  "FEATURE_AI_NATIVE_CAPSULES",
  "FEATURE_AI_NATIVE_PROVIDER",
  "FEATURE_AI_NATIVE_PROVIDER_ADAPTER",
  "FEATURE_AI_NATIVE_USAGE_V2",
  // S11-B4 (DX-302): research branches (BR-85) and capsule import (BR-83), default off.
  "FEATURE_AI_NATIVE_BRANCHES",
  "FEATURE_AI_NATIVE_CAPSULE_IMPORT",
] as const;
type AiNativeFlag = (typeof AI_NATIVE_FLAGS)[number];

/**
 * Every flag on with the fixture runtimes. `FEATURE_AI_NATIVE_PROVIDER_ADAPTER`
 * stays off: with the fixture bridge on it refuses boot (`config.ts:634`), so
 * "adapter off alone" is this configuration and the adapter-on boot drops the
 * fixture bridge instead (see the matrix below).
 */
const ALL_ON: Readonly<Record<AiNativeFlag, "true" | "false">> = Object.fromEntries(
  AI_NATIVE_FLAGS.map((flag) => [flag, flag === "FEATURE_AI_NATIVE_PROVIDER_ADAPTER" ? "false" : "true"]),
) as Record<AiNativeFlag, "true" | "false">;

interface GateStep {
  /** Any of these flags off fails the step. */
  flags: AiNativeFlag[];
  code: string;
}

const MODULE: GateStep = { flags: ["FEATURE_AI_NATIVE"], code: "AI_NATIVE_NOT_ENABLED" };
const step = (code: string, ...flags: AiNativeFlag[]): GateStep => ({ flags, code });
const EXPERIMENTS = step("AI_NATIVE_EXPERIMENTS_NOT_ENABLED", "FEATURE_AI_NATIVE_EXPERIMENTS");
const DISPATCH = step("AI_NATIVE_DISPATCH_NOT_ENABLED", "FEATURE_AI_NATIVE_DISPATCH");
const BATCH = step("AI_NATIVE_BATCH_NOT_ENABLED", "FEATURE_AI_NATIVE_BATCH");
const READOUT = step("AI_NATIVE_READOUT_NOT_ENABLED", "FEATURE_AI_NATIVE_READOUT");

/**
 * The guard chain of every AI Native controller, written from the controllers'
 * `@UseGuards` (and the ingress handler's inline check), in order; the session
 * guard (or the worker principal check) follows the last step. Kept by hand on
 * purpose: the spec compares it with the routes Nest actually mounted.
 */
const GATE_CHAINS: Readonly<Record<string, readonly GateStep[]>> = {
  AiNativeSessionController: [MODULE],
  AiNativeProfileController: [MODULE],
  AiNativeContextController: [MODULE],
  AiNativeAnalysisController: [MODULE, step("AI_NATIVE_ANALYSIS_NOT_ENABLED", "FEATURE_AI_NATIVE_ANALYSIS")],
  AiNativeAnalysisIngressController: [step("AI_NATIVE_ANALYSIS_NOT_ENABLED", "FEATURE_AI_NATIVE", "FEATURE_AI_NATIVE_ANALYSIS")],
  AiNativeDraftsController: [MODULE, step("AI_NATIVE_DRAFTS_NOT_ENABLED", "FEATURE_AI_NATIVE_DRAFTS")],
  AiNativePreviewController: [MODULE, step("AI_NATIVE_PREVIEW_NOT_ENABLED", "FEATURE_AI_NATIVE_PREVIEW", "FEATURE_AI_NATIVE_DRAFTS")],
  AiNativeAuthoringController: [MODULE, step("AI_NATIVE_AUTHORING_NOT_ENABLED", "FEATURE_AI_NATIVE_AUTHORING", "FEATURE_AI_NATIVE_DRAFTS")],
  AiNativeExperimentsController: [MODULE, EXPERIMENTS],
  AiNativeExperimentApprovalsController: [MODULE, EXPERIMENTS, DISPATCH],
  AiNativeCommandsController: [MODULE, EXPERIMENTS],
  AiNativeCommandDispatchController: [MODULE, EXPERIMENTS, DISPATCH],
  AiNativeExperimentBatchController: [MODULE, EXPERIMENTS, BATCH],
  AiNativeExperimentDispatchRemainingController: [MODULE, EXPERIMENTS, DISPATCH, BATCH],
  AiNativeExperimentControlsController: [MODULE, EXPERIMENTS, BATCH],
  AiNativeCommandRunCancelController: [MODULE, EXPERIMENTS, step("AI_NATIVE_RUN_CANCEL_NOT_ENABLED", "FEATURE_AI_NATIVE_RUN_CANCEL")],
  AiNativeReviewsController: [MODULE, step("AI_NATIVE_REVIEWS_NOT_ENABLED", "FEATURE_AI_NATIVE_READOUT", "FEATURE_AI_NATIVE_REVIEWS")],
  AiNativeReadoutController: [MODULE, READOUT],
  AiNativeProfileMemoryController: [MODULE, READOUT],
  AiNativeCapsulesController: [MODULE, step("AI_NATIVE_CAPSULES_NOT_ENABLED", "FEATURE_AI_NATIVE_CAPSULES", "FEATURE_AI_NATIVE_READOUT")],
  AiNativeProviderController: [MODULE, step("AI_NATIVE_PROVIDER_NOT_ENABLED", "FEATURE_AI_NATIVE_PROVIDER")],
  AiNativeUsageController: [MODULE, step("AI_NATIVE_USAGE_V2_NOT_ENABLED", "FEATURE_AI_NATIVE_USAGE_V2")],
  // S10-B1 (BR-78): the view-context selection route behind the context v1 flag.
  AiNativeViewSelectionController: [MODULE, step("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", "FEATURE_AI_NATIVE_CONTEXT_V1")],
  // S11-B4 (BR-85, BR-112, BR-83): branches need BRANCHES and CONTEXT_V1; the evaluation scope rides CONTEXT_V1; import sits behind the capsules gate.
  AiNativeBranchesController: [MODULE, step("AI_NATIVE_BRANCHES_NOT_ENABLED", "FEATURE_AI_NATIVE_BRANCHES", "FEATURE_AI_NATIVE_CONTEXT_V1")],
  AiNativeEvaluationScopeController: [MODULE, step("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", "FEATURE_AI_NATIVE_CONTEXT_V1")],
  AiNativeCapsuleImportsController: [MODULE, step("AI_NATIVE_CAPSULES_NOT_ENABLED", "FEATURE_AI_NATIVE_CAPSULES", "FEATURE_AI_NATIVE_READOUT"),
    step("AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED", "FEATURE_AI_NATIVE_CAPSULE_IMPORT")],
  // S11-E1 (C3 leftover): the scope-only ops metrics read behind the module gate only (values for the existing ADMIN role).
  AiNativeOpsMetricsController: [MODULE],
  // S11-F1: the session brief rides CONTEXT_V1; the baseline comparability read rides the readout flag.
  AiNativeBriefController: [MODULE, step("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", "FEATURE_AI_NATIVE_CONTEXT_V1")],
  AiNativeBaselineComparabilityController: [MODULE, READOUT],
  // S12-P2A: the runner status read sits behind the route 12 flags; the Loop Map summary behind the module gate.
  AiNativeBatchRunnerController: [MODULE, EXPERIMENTS, DISPATCH, BATCH],
  AiNativeLoopSummaryController: [MODULE],
  // S12-P2B (A2 §13.7): the actor's own preferences behind the module gate only.
  AiNativePreferencesController: [MODULE],
  // A3-G (B4): the availability read reports the module gate, so no flag closes it (the session guard still answers 401).
  AiNativeAvailabilityController: [],
  // A3-G (B1): run origins behind the experiments gate.
  AiNativeRunOriginsController: [MODULE, EXPERIMENTS],
};

/** What an unauthenticated request meets once every flag step passes. */
const OPEN_ANSWER: Readonly<Record<string, { status: number; code: string }>> = {
  AiNativeAnalysisIngressController: { status: 403, code: "ANALYSIS_INGRESS_FORBIDDEN" },
};
const SESSION_REQUIRED = { status: 401, code: "SESSION_REQUIRED" };
/** A well-formed but unknown Portal session token (the lookup itself is what the positive control needs). */
const SESSION_COOKIE = "__Host-portal_session=abcdefabcdefabcdefabcdef";

interface AiNativeRoute {
  controller: string;
  method: "GET" | "POST" | "PATCH";
  pattern: string;
  /** The pattern with each `:param` filled by a well-formed dummy id. */
  url: string;
}

const METHOD_NAMES: Partial<Record<RequestMethod, AiNativeRoute["method"]>> = {
  [RequestMethod.GET]: "GET",
  [RequestMethod.POST]: "POST",
  [RequestMethod.PATCH]: "PATCH",
};

const DUMMY: Record<string, string> = {
  sessionId: "ses_aaaaaaaaaaaaaaaaaaaa",
  turnId: "trn_aaaaaaaaaaaaaaaaaaaa",
  taskId: "tsk_aaaaaaaaaaaaaaaaaaaa",
  interactionId: "int_aaaaaaaaaaaaaaaaaaaa",
};

function joinPath(base: string, path: string): string {
  const parts = [base, path].map((part) => part.replace(/^\/+|\/+$/g, "")).filter((part) => part.length > 0);
  return `/${parts.join("/")}`;
}

/** Every AI Native route from the Nest metadata of `AI_NATIVE_CONTROLLERS` (prototype chain included). */
function aiNativeRoutes(): AiNativeRoute[] {
  const routes: AiNativeRoute[] = [];
  for (const controller of AI_NATIVE_CONTROLLERS) {
    const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? "");
    const seen = new Set<string>();
    for (let proto = controller.prototype as object | null; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto) as object | null) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === "constructor" || seen.has(name)) continue;
        const handler = Object.getOwnPropertyDescriptor(proto, name)?.value as unknown;
        if (typeof handler !== "function") continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        const verb = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (path === undefined || verb === undefined) continue;
        seen.add(name);
        const method = METHOD_NAMES[verb];
        if (!method) throw new Error(`unexpected verb ${verb} on ${controller.name}.${name}`);
        const pattern = joinPath(base, path);
        const url = pattern.replace(/:([A-Za-z]+)/g, (_, param: string) => DUMMY[param] ?? `${param.replace(/Id$/, "").toLowerCase()}_aaaaaaaaaaaaaaaaaaaa`);
        routes.push({ controller: controller.name, method, pattern, url });
      }
    }
  }
  return routes.sort((a, b) => `${a.pattern} ${a.method}`.localeCompare(`${b.pattern} ${b.method}`));
}

/** The typed 404 code a route answers under `flags`, or null when every flag step passes. */
function expectedGate(route: Pick<AiNativeRoute, "controller">, flags: Readonly<Record<string, string>>): string | null {
  const chain = GATE_CHAINS[route.controller];
  if (!chain) throw new Error(`no gate chain for ${route.controller}`);
  for (const gate of chain) {
    if (gate.flags.some((flag) => flags[flag] !== "true")) return gate.code;
  }
  return null;
}

/** The boot matrix: all on, global off, then each sub-flag off alone in config order, plus the adapter-on variant. */
function bootMatrix(): Array<{ label: string; flags: Record<AiNativeFlag, "true" | "false"> }> {
  const rows: Array<{ label: string; flags: Record<AiNativeFlag, "true" | "false"> }> = [{ label: "ALL_ON", flags: { ...ALL_ON } }];
  for (const flag of AI_NATIVE_FLAGS) {
    if (flag === "FEATURE_AI_NATIVE_PROVIDER_ADAPTER") {
      // Adapter off alone = ALL_ON; the adapter-on side needs the fixture bridge off (boot refusal otherwise).
      rows.push({ label: `${flag}=true (fixture bridge off)`, flags: { ...ALL_ON, FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true" } });
      continue;
    }
    rows.push({ label: `${flag}=false`, flags: { ...ALL_ON, [flag]: "false" } });
  }
  return rows;
}

/**
 * The two 5 s sweeps (turn worker outbox, analysis outbox) may query the pool
 * from a timer while a request runs; their calls are recognised by their own
 * frames and not counted. Async context does not survive `app.inject` here
 * (measured), so attribution is by call stack, not by AsyncLocalStorage.
 */
const SWEEP_FRAMES = /[\\/](turn-worker|outbox\.service|governor\.service)\.ts:/;

/** A closed-port pool counting every `connect` / `query` that is not a background sweep. */
function countingPool(): { pool: Pool; touches: () => number } {
  const pool = new Pool({ connectionString: CLOSED_DB, connectionTimeoutMillis: 200 });
  let touches = 0;
  for (const method of ["connect", "query"] as const) {
    const original = (pool[method] as (...args: unknown[]) => unknown).bind(pool);
    (pool as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
      // Only a direct call counts: pg-pool's own query() calls connect() on the same object.
      const stack = new Error().stack ?? "";
      if (!SWEEP_FRAMES.test(stack) && !(method === "connect" && /pg-pool[\\/]index\.js/.test(stack))) touches += 1;
      return original(...args);
    };
  }
  return { pool, touches: () => touches };
}

interface Booted {
  app: NestFastifyApplication;
  pool: Pool;
  touches: () => number;
}

async function boot(flags: Readonly<Record<string, string>>, extra: Record<string, string> = {}): Promise<Booted> {
  const config = testConfig({ DATABASE_URL: CLOSED_DB, ...flags, ...extra });
  const { pool, touches } = countingPool();
  const app = await createControlApiApp(config, pool);
  return { app, pool, touches };
}

async function close(booted: Booted | undefined): Promise<void> {
  await booted?.app.close();
  await booted?.pool.end();
}

async function call(booted: Booted, route: Pick<AiNativeRoute, "method" | "url">, requestId: string, headers: Record<string, string> = {}) {
  const before = booted.touches();
  const response = await booted.app.inject({
    method: route.method,
    url: route.url,
    headers: { "x-request-id": requestId, ...headers },
    payload: route.method === "GET" ? undefined : {},
  });
  return { response, touched: booted.touches() - before };
}

const routeTable = (booted: Booted): string => booted.app.getHttpAdapter().getInstance().printRoutes({ commonPrefix: false });

/** Research and core GET routes of the manual QuantBT shell (unauthenticated here; authenticated on the test DB). */
const RESEARCH_GETS = [
  "/api/v1/research/journey",
  "/api/v1/quantbt/runs",
  `/api/v1/quantbt/runs/rrun_${"a".repeat(32)}/evidence`,
  "/api/v1/research/alphas",
  "/api/v1/research/runs/setup-options",
  "/api/workspaces",
] as const;

describe("AI Native S9-Q2 · flag matrix on the mounted app (DX-271)", () => {
  const routes = aiNativeRoutes();
  const matrix = bootMatrix();
  let allOn: Booted;
  let baselineTable: string;

  beforeAll(async () => {
    allOn = await boot(ALL_ON);
    baselineTable = routeTable(allOn);
  }, 60_000);

  afterAll(async () => {
    await close(allOn);
  });

  it("lists the 22 flags in config.ts order, every one defaulting to false", () => {
    const parsed = Object.keys(testConfig()).filter((key) => key.startsWith("FEATURE_AI_NATIVE"));
    expect(parsed).toEqual([...AI_NATIVE_FLAGS]);
    const defaults = testConfig() as unknown as Record<string, string>;
    expect(AI_NATIVE_FLAGS.every((flag) => defaults[flag] === "false")).toBe(true);
    expect(matrix).toHaveLength(23); // S11-B4: + BRANCHES, + CAPSULE_IMPORT
  });

  it("enumerates every mounted AI Native route from the controllers and has a gate chain for each controller", () => {
    expect(new Set(routes.map((route) => route.controller))).toEqual(new Set(Object.keys(GATE_CHAINS)));
    expect(AI_NATIVE_CONTROLLERS.map((controller) => controller.name).sort()).toEqual(Object.keys(GATE_CHAINS).sort());
    const fastify = allOn.app.getHttpAdapter().getInstance();
    for (const route of routes) {
      expect(fastify.hasRoute({ method: route.method, url: route.pattern }), `${route.method} ${route.pattern}`).toBe(true);
    }
    expect(new Set(routes.map((route) => `${route.method} ${route.pattern}`)).size).toBe(routes.length);
    expect(routes.length).toBe(108); // A4-D: + ops workers read; A3 W2D: + full verification record; A3-G: + availability, + run origins; A3 U-R3: + registered source read; S12-P2B: + preferences read / save; S12-P2A: + runner status read, + Loop Map summary, + interaction cancel; S11-F1: + brief read / save, + baseline comparability read; S11-E1: + ops metrics read; S10-B1: + analysis attempt cancel, + view-context selection; S10-B2: + records accept, core entries, core approve (READOUT); S11-B1: + drafts cold entry, revision contract, latest validation; S11-B5: + continuation; S11-B4: + branches 2, evaluation scope 2, capsule list / selection 2, imports 2, usage totals 1
  });

  it("refuses the two adapter boots of config.ts:634-638 and boots the adapter with the provider on and the fixture bridge off", async () => {
    expect(() => testConfig({ FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true", FEATURE_AI_NATIVE_PROVIDER: "true" }))
      .toThrow(/^AI_NATIVE_BRIDGE_CONFLICT: FEATURE_AI_NATIVE_PROVIDER_ADAPTER and FEATURE_AI_NATIVE_FIXTURE_BRIDGE are mutually exclusive$/);
    // The conflict is checked first: with the provider off as well the conflict is still the reason.
    expect(() => testConfig({ FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" })).toThrow(/^AI_NATIVE_BRIDGE_CONFLICT/);
    expect(() => testConfig({ FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true" })).toThrow(/^FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true requires FEATURE_AI_NATIVE_PROVIDER=true$/);
    expect(() => testConfig({ ...ALL_ON, FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true" })).toThrow(/^AI_NATIVE_BRIDGE_CONFLICT/);
    expect(testConfig({ FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_PROVIDER: "true" }).FEATURE_AI_NATIVE_PROVIDER_ADAPTER).toBe("true");
    expect(testConfig({ ...ALL_ON }).FEATURE_AI_NATIVE).toBe("true");
  });

  it("answers the typed 404 on exactly the gated routes for each of the 23 boots, before the session lookup and without a database touch, and never changes the route table", async () => {
    const gatedBy: Record<string, string[]> = {};
    for (const row of matrix) {
      const booted = row.label === "ALL_ON" ? allOn : await boot(row.flags);
      try {
        expect(routeTable(booted), `${row.label}: route table`).toBe(baselineTable);
        const gated: string[] = [];
        for (const [index, route] of routes.entries()) {
          const requestId = `req-flagoff-${index}`;
          const { response, touched } = await call(booted, route, requestId);
          const label = `${row.label} · ${route.method} ${route.pattern}`;
          const expected = expectedGate(route, row.flags);
          const body = response.json() as { error?: { code?: string; message?: string }; request_id?: string };
          // The same request carrying a session cookie: the session guard would look the session up in the database.
          const withCookie = await call(booted, route, requestId, { cookie: SESSION_COOKIE });
          const cookieBody = withCookie.response.json() as { error?: { code?: string } };
          if (expected) {
            gated.push(`${route.method} ${route.pattern}`);
            expect(response.statusCode, label).toBe(404);
            expect(body.error?.code, label).toBe(expected);
            expect(body.error?.message, label).toBe(AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE);
            expect(body.request_id, label).toBe(requestId);
            expect(touched, `${label}: database touched`).toBe(0);
            // Gated before the session guard: the cookie changes nothing and the database is never asked.
            expect(withCookie.response.body, `${label} (cookie)`).toBe(response.body);
            expect(withCookie.touched, `${label} (cookie): database touched`).toBe(0);
          } else {
            const open = OPEN_ANSWER[route.controller] ?? SESSION_REQUIRED;
            expect(response.statusCode, label).toBe(open.status);
            expect(body.error?.code, label).toBe(open.code);
            expect(touched, `${label}: database touched`).toBe(0);
            if (open === SESSION_REQUIRED) {
              // Positive control of the counter: past the flag guards the session lookup reaches the (closed) pool.
              expect(withCookie.response.statusCode, `${label} (cookie)`).toBe(503);
              expect(cookieBody.error?.code, `${label} (cookie)`).toBe("PORTAL_AUTHORITY_UNAVAILABLE");
              expect(withCookie.touched, `${label} (cookie): database touched`).toBeGreaterThan(0);
            } else {
              expect(withCookie.response.statusCode, `${label} (cookie)`).toBe(open.status);
              expect(withCookie.touched, `${label} (cookie)`).toBe(0);
            }
          }
        }
        gatedBy[row.label] = gated;
      } finally {
        if (booted !== allOn) await close(booted);
      }
    }
    // The flags without a route of their own gate nothing: they select runtimes, plans or the bridge.
    // S10-B1 (BR-78): FEATURE_AI_NATIVE_CONTEXT_V1 now gates the selection route (counted below), so it left this list.
    for (const flag of ["FEATURE_AI_NATIVE_FIXTURE_BRIDGE", "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE", "FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER",
      "FEATURE_AI_NATIVE_FIXTURE_RUNS"] as const) {
      expect(gatedBy[`${flag}=false`], flag).toEqual([]);
    }
    expect(gatedBy["ALL_ON"]).toEqual([]);
    expect(gatedBy["FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true (fixture bridge off)"]).toEqual([]);
    // A3-G (B4): every route but the availability read, which reports this gate instead of answering it.
    expect(gatedBy["FEATURE_AI_NATIVE=false"]).toHaveLength(routes.length - 1);
    expect(routes.filter((route) => !gatedBy["FEATURE_AI_NATIVE=false"]!.includes(`${route.method} ${route.pattern}`))
      .map((route) => route.controller)).toEqual(["AiNativeAvailabilityController"]);
    // Counts per flag (the report's flag table).
    const counts = Object.fromEntries(Object.entries(gatedBy).map(([label, list]) => [label, list.length]));
    expect(counts).toEqual({
      "ALL_ON": 0,
      "FEATURE_AI_NATIVE=false": 98 + 3 + 2 + 1 + 1 + 1 + 1, // A4-D: ops workers read; A3 W2D: full verification record; A3-G: run origins (the availability read is not gated); A3 U-R3: registered source read; S12-P2A: runner status, Loop Map summary, interaction cancel; S12-P2B: preferences read / save; S10-B1 + S10-B2; S11-B1 + S11-B5 + S11-B4; S11-E1 ops metrics; S11-F1 brief 2 + baseline 1
      "FEATURE_AI_NATIVE_FIXTURE_BRIDGE=false": 0,
      "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE=false": 0,
      "FEATURE_AI_NATIVE_ANALYSIS=false": 11, // S10-B1: + cancel
      "FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=false": 0,
      "FEATURE_AI_NATIVE_DRAFTS=false": 19 + 3 + 1, // A3 U-R3: registered source read (drafts controller); S11-B1: cold entry and revision contract (drafts), latest validation (authoring, gated by drafts too)
      "FEATURE_AI_NATIVE_PREVIEW=false": 3,
      "FEATURE_AI_NATIVE_AUTHORING=false": 5 + 1, // S11-B1: latest validation
      "FEATURE_AI_NATIVE_EXPERIMENTS=false": 16 + 1 + 1 + 1, // A3 W2D: + full verification record; A3-G: + run origins; S11-B5: + continuation; S12-P2A: + runner status
      "FEATURE_AI_NATIVE_DISPATCH=false": 4 + 1, // S11-B5: + continuation; S12-P2A: + runner status
      "FEATURE_AI_NATIVE_FIXTURE_RUNS=false": 0,
      "FEATURE_AI_NATIVE_BATCH=false": 6 + 1, // S11-B5: + continuation; S12-P2A: + runner status
      "FEATURE_AI_NATIVE_RUN_CANCEL=false": 1,
      "FEATURE_AI_NATIVE_READOUT=false": 8 + 3 + 4 + 1, // S10-B2; S11-B4: capsule list, selection, imports (behind the capsules gate); S11-F1: baseline comparability
      "FEATURE_AI_NATIVE_REVIEWS=false": 2,
      "FEATURE_AI_NATIVE_CONTEXT_V1=false": 1 + 4 + 2, // S10-B1: the selection route; S11-B4: branches 2, evaluation scope 2; S11-F1: brief 2
      "FEATURE_AI_NATIVE_CAPSULES=false": 2 + 4, // S11-B4: capsule list, selection, imports
      "FEATURE_AI_NATIVE_PROVIDER=false": 5,
      "FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true (fixture bridge off)": 0,
      "FEATURE_AI_NATIVE_USAGE_V2=false": 1 + 1, // S11-B4: usage totals
      "FEATURE_AI_NATIVE_BRANCHES=false": 2, // S11-B4
      "FEATURE_AI_NATIVE_CAPSULE_IMPORT=false": 2, // S11-B4
    });
  }, 240_000);

  it("keeps command read and reconcile reachable with dispatch, batch or run-cancel off (G:1908); only experiments off closes them", async () => {
    const read = routes.find((route) => route.method === "GET" && route.pattern === "/api/v1/quantbt/ai-native/commands/:commandId")!;
    const reconcile = routes.find((route) => route.method === "POST" && route.pattern === "/api/v1/quantbt/ai-native/commands/:commandId/reconcile")!;
    expect(read).toBeDefined();
    expect(reconcile).toBeDefined();
    for (const flag of ["FEATURE_AI_NATIVE_DISPATCH", "FEATURE_AI_NATIVE_BATCH", "FEATURE_AI_NATIVE_RUN_CANCEL", "FEATURE_AI_NATIVE_FIXTURE_RUNS"] as const) {
      const flags = { ...ALL_ON, [flag]: "false" };
      expect(expectedGate(read, flags), flag).toBeNull();
      expect(expectedGate(reconcile, flags), flag).toBeNull();
    }
    expect(expectedGate(read, { ...ALL_ON, FEATURE_AI_NATIVE_EXPERIMENTS: "false" })).toBe("AI_NATIVE_EXPERIMENTS_NOT_ENABLED");
    const booted = await boot({ ...ALL_ON, FEATURE_AI_NATIVE_DISPATCH: "false", FEATURE_AI_NATIVE_BATCH: "false", FEATURE_AI_NATIVE_RUN_CANCEL: "false" });
    try {
      for (const route of [read, reconcile]) {
        const { response, touched } = await call(booted, route, "req-reconcile-1");
        expect(response.statusCode, route.pattern).toBe(401);
        expect((response.json() as { error: { code: string } }).error.code).toBe("SESSION_REQUIRED");
        expect(touched).toBe(0);
      }
    } finally {
      await close(booted);
    }
  }, 60_000);

  it("answers research and core GET routes byte for byte the same with AI Native all on and all off", async () => {
    const off = await boot({ ...ALL_ON, FEATURE_AI_NATIVE: "false" });
    const none = await boot({});
    try {
      for (const url of RESEARCH_GETS) {
        const answers = [];
        for (const booted of [allOn, off, none]) {
          const response = await booted.app.inject({ method: "GET", url, headers: { "x-request-id": "req-research-1" } });
          answers.push({ status: response.statusCode, type: response.headers["content-type"], body: response.body });
        }
        expect(answers[1], url).toEqual(answers[0]);
        expect(answers[2], url).toEqual(answers[0]);
        expect(answers[0].status, url).toBe(401);
      }
      expect(routeTable(off)).toBe(baselineTable);
      expect(routeTable(none)).toBe(baselineTable);
    } finally {
      await close(off);
      await close(none);
    }
  }, 60_000);
});

// ---------------------------------------------------------------- S7 reads with the S8 flags off

/** Ids, digests and ETag digests replaced by order of appearance, so two wirings compare byte for byte. */
function normalized(value: unknown): string {
  const seen = new Map<string, string>();
  return JSON.stringify(value).replace(/\b[a-z]{3}_[a-z2-7]{20}\b|sha256:[0-9a-f]{64}|"an-[a-z0-9-]+-[0-9a-f]{32}\\"/g, (match) => {
    if (!seen.has(match)) seen.set(match, `<${seen.size}>`);
    return seen.get(match)!;
  });
}

/** The S7 wiring of the session reads (no provider, usage v2 or context v1 argument anywhere), on its own store. */
function s7Wiring() {
  const store = new AiNativeMemoryStore();
  store.addMember(WS_A, ACTOR_A.actorUserId);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const gateway = new AgentGateway(store, new FixtureBridge(), fanout, clock, new AiNativeToolExecutor(null));
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" } as never);
  const sessions = new AiNativeSessionService(store, fanout, clock);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
  return { store, clock, sessions, messages, worker };
}

type Reads = { snapshot: unknown; usage: unknown; activity: unknown; etags: string[] };

async function conversation(
  sessions: AiNativeSessionService, messages: AiNativeMessageService, worker: AiNativeTurnWorker, clock: StepClock, texts: readonly string[],
): Promise<Reads> {
  const session = (await sessions.create(ACTOR_A, { workspace_id: WS_A, mode: "ASK", idempotency_key: "flagoff-create-0001" }, WS_A)).session;
  let n = 0;
  for (const text of texts) {
    n += 1;
    const revision = (await sessions.snapshot(ACTOR_A, session.session_id, null)).body.context.revision;
    await messages.send(ACTOR_A, session.session_id, { client_message_id: `flagoff-msg-${n}`, idempotency_key: `flagoff-send-${n}`, text, mode: "ASK",
      context_revision: revision });
    await worker.drain();
  }
  clock.t = 1_793_000_000_000;
  const snapshot = await sessions.snapshot(ACTOR_A, session.session_id, "view_main");
  clock.t = 1_793_000_000_000;
  const usage = await sessions.usage(ACTOR_A, session.session_id);
  clock.t = 1_793_000_000_000;
  const activity = await sessions.activity(ACTOR_A, session.session_id, { after_seq: 0, limit: 200 });
  return { snapshot: snapshot.body, usage: usage.body, activity: activity.body, etags: [snapshot.etag, usage.etag].map((etag) => etag.replace(/[0-9a-f]{16,}/g, "<d>")) };
}

describe("AI Native S9-Q2 · S7 snapshot, usage and activity with the S8 flags off (DX-271, S8 rule)", () => {
  const texts = ["Is the gate timing different?", "fixture:reconnect"] as const;

  it("FEATURE_AI_NATIVE_PROVIDER and FEATURE_AI_NATIVE_USAGE_V2 off: snapshot, usage, activity and ETag shapes equal the S7 wiring byte for byte", async () => {
    const s7 = s7Wiring();
    const before = await conversation(s7.sessions, s7.messages, s7.worker, s7.clock, texts);
    const h = usageHarness({ provider: false, usageV2: false, contextV1: false });
    const after = await conversation(h.sessions, h.messages, h.worker, h.clock, texts);
    expect(normalized(after.snapshot)).toBe(normalized(before.snapshot));
    expect(normalized(after.usage)).toBe(normalized(before.usage));
    expect(normalized(after.activity)).toBe(normalized(before.activity));
    expect(after.etags).toEqual(before.etags);
    expect(JSON.stringify(after.usage)).not.toMatch(/"cost"|"metrics"|"facts"/);
    expect(JSON.stringify(after.snapshot)).not.toMatch(/"provider"/);
    expect(h.store.state.usage_facts ?? []).toEqual([]);
    expect(h.providerStore.state.bindings).toEqual([]);
  });

  it("each S8 flag off alone keeps its own S7 read: provider off → the S7 snapshot; usage v2 off → the S7 usage body", async () => {
    const s7 = s7Wiring();
    const before = await conversation(s7.sessions, s7.messages, s7.worker, s7.clock, texts);
    const providerOff = usageHarness({ provider: false, usageV2: true, contextV1: false });
    const a = await conversation(providerOff.sessions, providerOff.messages, providerOff.worker, providerOff.clock, texts);
    expect(normalized(a.snapshot)).toBe(normalized(before.snapshot));
    expect(normalized(a.activity)).toBe(normalized(before.activity));
    const usageOff = usageHarness({ provider: true, usageV2: false, contextV1: false });
    const b = await conversation(usageOff.sessions, usageOff.messages, usageOff.worker, usageOff.clock, texts);
    expect(normalized(b.usage)).toBe(normalized(before.usage));
  });
});

// S10-C1 (DX-292) rows: send actions (BR-94) and the BR-27 reads leave every flag-off path as it was at aa9a9939.
import { buildManifest } from "../src/ai-native/context/manifest";
import { AI_NATIVE_REPLAY_READER } from "../src/ai-native/context/readers/replay";
import { toolsForMode } from "../src/ai-native/gateway/policy";
import { readViewsGateFor } from "../src/ai-native/gateway/read-gate";

describe("AI Native S10-C1 · flag-off rows: send actions and BR-27 reads (DX-292)", () => {
  /** The ANX-01 tool lists of aa9a9939 (`toolsForMode`, no task kind): an ANX-01 compile offers exactly these. */
  const ANX01_ASK = ["research.read_session_context", "research.read_evidence", "research.read_alpha", "research.read_capabilities", "research.read_run_spec",
    "research.list_runs", "research.read_evidence_bundle", "research.read_split", "research.read_search", "research.read_freeze", "research.read_replay",
    "research.read_series", "research.read_compare", "research.read_lineage", "research.read_report", "research.read_release_candidate", "research.search_lexical",
    "market.resolve_context", "market.read_bars", "market.find_episodes", "analysis.execute", "draft.read", "authoring.read_validation", "experiments.prepare",
    "experiments.read", "experiments.steer", "experiments.review_remaining", "observations.propose", "decisions.propose", "profiles.read", "readouts.read"];

  it("an ANX-01 compile offers the aa9a9939 tool list; research.read_run_progress only reaches context v1 subsets", () => {
    expect(toolsForMode("ASK").map((tool) => tool.name)).toEqual(ANX01_ASK);
    expect(toolsForMode("BUILD").map((tool) => tool.name)).toEqual([...ANX01_ASK.slice(0, 22), "draft.propose_change", "preview.request", ...ANX01_ASK.slice(22)]);
  });

  it("a send without action_id is the CHAT send it was; a classified action without its flags writes nothing", async () => {
    const s7 = s7Wiring();
    const session = (await s7.sessions.create(ACTOR_A, { workspace_id: WS_A, mode: "ASK", idempotency_key: "s10c1-create-0001" }, WS_A)).session;
    const revision = (await s7.sessions.snapshot(ACTOR_A, session.session_id, null)).body.context.revision;
    const before = JSON.stringify(s7.store.state);
    const refused = await s7.messages.send(ACTOR_A, session.session_id, { client_message_id: "s10c1-msg-1", idempotency_key: "s10c1-send-1", text: "scan", mode: "ASK",
      context_revision: revision, action_id: "analysis.request" }).then(() => null, (error: unknown) => error);
    expect(refused).toMatchObject({ code: "AI_NATIVE_SEND_ACTION_NOT_ENABLED", status: 409 });
    expect(JSON.stringify(s7.store.state)).toBe(before);
    const plain = await s7.messages.send(ACTOR_A, session.session_id, { client_message_id: "s10c1-msg-2", idempotency_key: "s10c1-send-2", text: "scan", mode: "ASK",
      context_revision: revision });
    expect(plain.task.kind).toBe("CHAT");
  });

  it("the BR-27 reads answer a typed absence and call no reader without FEATURE_AI_NATIVE_CONTEXT_V1", async () => {
    expect(readViewsGateFor({})).toEqual({ enabled: false });
    expect(readViewsGateFor({ FEATURE_AI_NATIVE_CONTEXT_V1: "false" })).toEqual({ enabled: false });
    let reads = 0;
    const read = async () => { reads += 1; throw new Error("no reader call expected"); };
    const tools = new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_REPLAY_READER ? { kind: "REAL", read } as T : null) });
    const run = `rrun_${"5".repeat(32)}`;
    const context = { contextRevision: 1, manifest: buildManifest({ actorUserId: ACTOR_A.actorUserId, workspaceId: WS_A, mode: "ASK", pinnedRefs: [{ ref_kind: "RUN", ref: run }] }),
      pinnedRefs: [{ ref_kind: "RUN" as const, ref: run }], actorUserId: ACTOR_A.actorUserId, workspaceId: WS_A, nowUtcMs: 1 };
    const output = await tools.execute("research.read_replay", { run_id: run, view: "WINDOW_ANALYTICS" }, context);
    expect(output.card).toMatchObject({ absence: { code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED" }, complete: true });
    expect(reads).toBe(0);
  });
});

// S10-B1 (append only; dynamic imports keep the rows above untouched).
describe("AI Native S10-B1 · flags off keep the S9 reads (DX-291)", () => {
  async function selectionWiring(contextV1: boolean, stored: boolean) {
    const { AiNativeExperimentsMemoryStore } = await import("../src/ai-native/experiments/experiments.memory-store");
    const { AiNativeViewSelectionService } = await import("../src/ai-native/experiments/view-selection.service");
    const store = new AiNativeMemoryStore();
    store.addMember(WS_A, ACTOR_A.actorUserId);
    const clock = new StepClock();
    const fanout = new AiNativeEventsFanout();
    const experiments = new AiNativeExperimentsMemoryStore();
    experiments.addMember(WS_A, ACTOR_A.actorUserId);
    const selections = new AiNativeViewSelectionService(experiments, clock, { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: contextV1 ? "true" : "false" });
    const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, null, null, null, selections);
    const session = (await sessions.create(ACTOR_A, { workspace_id: WS_A, mode: "ASK", idempotency_key: "flagoff-s10b1-0001" }, WS_A)).session;
    if (stored) {
      experiments.state.selections!.push({ selection_id: "vsl_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS_A, session_id: session.session_id, view_context_id: "view_main", seq: 1,
        experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", node_id: null, actor_user_id: ACTOR_A.actorUserId, created_at_utc_ms: 1 });
    }
    clock.t = 1_793_000_000_000;
    const snapshot = await sessions.snapshot(ACTOR_A, session.session_id, "view_main");
    return { body: snapshot.body, etag: snapshot.etag.replace(/[0-9a-f]{16,}/g, "<d>") };
  }

  it("FEATURE_AI_NATIVE_CONTEXT_V1 off: a snapshot with stored selection rows equals the S9 snapshot (no reader) byte for byte; on with none stored too", async () => {
    const s9 = s7Wiring();
    const session = (await s9.sessions.create(ACTOR_A, { workspace_id: WS_A, mode: "ASK", idempotency_key: "flagoff-s10b1-0001" }, WS_A)).session;
    s9.clock.t = 1_793_000_000_000;
    const before = await s9.sessions.snapshot(ACTOR_A, session.session_id, "view_main");
    const baseline = { body: before.body, etag: before.etag.replace(/[0-9a-f]{16,}/g, "<d>") };
    for (const [contextV1, stored] of [[false, true], [true, false]] as const) {
      const after = await selectionWiring(contextV1, stored);
      expect(normalized(after.body)).toBe(normalized(baseline.body));
      expect(after.etag).toBe(baseline.etag);
    }
  });

  it("FEATURE_AI_NATIVE_ANALYSIS off: an attempt transition appends no event; an invalidation without subject is the S9 payload", async () => {
    const { AiNativeAnalysisEvents } = await import("../src/ai-native/analysis/analysis.events");
    const { AiNativeAnalysisMemoryStore } = await import("../src/ai-native/analysis/analysis.store");
    const { AiNativeSnapshotInvalidatedPayloadSchema } = await import("../src/ai-native/session.contract");
    const s9 = s7Wiring();
    const session = (await s9.sessions.create(ACTOR_A, { workspace_id: WS_A, mode: "ASK", idempotency_key: "flagoff-s10b1-0002" }, WS_A)).session;
    const events = new AiNativeAnalysisEvents(new AiNativeAnalysisMemoryStore(), s9.clock, { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "false" } as never,
      s9.store, new AiNativeEventsFanout());
    const before = await s9.sessions.activity(ACTOR_A, session.session_id, { after_seq: 0, limit: 200 });
    expect(await events.attemptChanged("ana_aaaaaaaaaaaaaaaaaaaa")).toBeNull();
    expect((await s9.sessions.activity(ACTOR_A, session.session_id, { after_seq: 0, limit: 200 })).body.items).toEqual(before.body.items);
    expect((await s9.sessions.snapshot(ACTOR_A, session.session_id, null)).body.snapshot_revision).toBe(1);
    expect(AiNativeSnapshotInvalidatedPayloadSchema.parse({ snapshot_revision: 2, reason_code: "CONTEXT_UPDATED" })).toEqual({ snapshot_revision: 2, reason_code: "CONTEXT_UPDATED" });
  });
});

// S10-B2 (BR-30, BR-31, BR-33, BR-84, F5-02) · CONTEXT_V1 off and READOUT off
// read the S9 bytes even when the S10 rows exist (facts on exposure rows,
// acceptances, core entries and revisions). Modules load inside the block so
// the S9 imports above stay as they were.
describe("AI Native S10-B2 · memory, exposure and profile reads with their flags off (DX-295)", () => {
  const WS = "ws_s10_b2_off";
  const USER = "usr_s10_b2_off";
  const ALPHA = "a-s10-b2-off";
  const RUN = `rrun_${"3".repeat(32)}`;

  const load = async () => ({
    exposure: await import("../src/ai-native/profile/exposure.service"),
    profileStore: await import("../src/ai-native/profile/profile.memory-store"),
    profile: await import("../src/ai-native/profile/profile.service"),
    memoryStore: await import("../src/ai-native/memory/memory.memory-store"),
    proposals: await import("../src/ai-native/memory/proposals.service"),
    experiments: await import("../src/ai-native/experiments/experiments.memory-store"),
    ids: await import("../src/ai-native/ids"),
  });

  const exposureRow = (sessionId: string, exposureId: string): import("../src/ai-native/session.store").ExposureRow => ({
    exposure_id: exposureId, workspace_id: WS, session_id: sessionId, task_id: "tsk_s10b2offaaaaaaaaaaa", turn_id: "trn_s10b2offaaaaaaaaaaa", tool_call_id: "tc_1",
    channel: "TOOL" as const, operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE" as const, ref: { run_id: RUN, alpha_id: ALPHA },
    complete: true, truncated: false, lane_state: null, delivered_at_utc_ms: 1_780_000_000_500, policy: "EXPOSED" as const,
  });

  it("CONTEXT_V1 off: rows stored with facts read byte for byte like rows without them (exposure page, profile, ETags)", async () => {
    const m = await load();
    const read = async (withFacts: boolean) => {
      const store = new AiNativeMemoryStore();
      const profiles = new m.profileStore.AiNativeProfileMemoryStore();
      store.addMember(WS, USER);
      profiles.addMember(WS, USER);
      const clock = new StepClock();
      const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "false" };
      const sessionId = "ses_s10b2offexposureaaaa";
      store.state.sessions[sessionId] = { session_id: sessionId, workspace_id: WS, owner_user_id: USER } as never;
      profiles.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
      for (const index of [1, 2]) {
        const row = exposureRow(sessionId, `exp_s10b2off${String(index).repeat(10)}`);
        const stored = withFacts ? { ...row, facts: m.exposure.exposureFactsOf(row.ref, "CHAT", "READ_RESULT") } : row;
        await store.withSystem((tx) => tx.insertExposure(stored));
        profiles.addExposure(stored);
      }
      const page = await new m.exposure.AiNativeExposureService(store, clock, config as never).list({ actorUserId: USER }, sessionId, undefined);
      const profile = await new m.profile.AiNativeProfileService(profiles, clock, undefined, config as never).profile({ actorUserId: USER }, WS, ALPHA, undefined);
      return JSON.stringify({ page, profile });
    };
    const bare = await read(false);
    expect(await read(true)).toBe(bare);
    expect(bare).not.toMatch(/"facts"/);
  });

  it("READOUT off: an accepted proposal and an approved core leave the profile body and ETag of the S9 read unchanged", async () => {
    const m = await load();
    const store = new AiNativeMemoryStore();
    const profiles = new m.profileStore.AiNativeProfileMemoryStore();
    const experiments = new m.experiments.AiNativeExperimentsMemoryStore();
    store.addMember(WS, USER);
    profiles.addMember(WS, USER);
    experiments.addMember(WS, USER);
    const clock = new StepClock();
    const on = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true" };
    const off = { ...on, FEATURE_AI_NATIVE_READOUT: "false" };
    const findings = { async checkValues() { return []; }, async evidenceRead() { return []; } };
    const created = await new AiNativeSessionService(store, new AiNativeEventsFanout(), clock).create({ actorUserId: USER },
      { workspace_id: WS, mode: "ASK", initial_context: { refs: [{ ref_kind: "ALPHA", ref: ALPHA }] }, idempotency_key: "s10b2-off-create-0001" }, WS);
    const sessionId = created.session.session_id;
    profiles.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: [{ ref_kind: "ALPHA", ref: ALPHA }] });
    experiments.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const card = { kind: "READ_RECEIPT", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE",
      ref: { run_id: RUN, lane: "HISTORICAL" }, read_at_utc_ms: 1_780_000_000_001, complete: true, continuation: null, truncated: false };
    await store.withActor({ actorUserId: USER }, "write", (tx) => tx.appendEvents(sessionId, [{ task_id: null, turn_id: null, attempt_id: null,
      type: "tool.call.completed", payload: { tool_call_id: "tc_s10b2off", name: "research.read_evidence_bundle", outcome: "SUCCEEDED",
        operation_receipt_ref: null, truncated: false, failure_code: null, summary: "evidence read", card } }], clock.now()));
    profiles.addSessionCard(sessionId, card);
    const memory = new m.memoryStore.AiNativeMemoryTablesMemoryStore(store, profiles, experiments);
    const proposals = new m.proposals.AiNativeMemoryProposalsService(memory, clock, findings as never, on as never, null);
    const scope = { actorUserId: USER, workspaceId: WS, sessionId, taskId: m.ids.newAiNativeId("tsk"), taskKind: "CHAT" as const, turnId: m.ids.newAiNativeId("trn"),
      pinnedRefs: [{ ref_kind: "ALPHA" as const, ref: ALPHA }] };
    const proposed = (await proposals.proposeObservation(scope, { alpha_id: ALPHA, observation: { assertion: "holds", value: null, method: null,
      scope: { lane: "HISTORICAL", window: null, fold: null }, run_id: null,
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: null }] } })).record_ids[0];
    const offService = new m.profile.AiNativeProfileService(profiles, clock, undefined, off as never, findings as never);
    const onService = new m.profile.AiNativeProfileService(profiles, clock, undefined, on as never, findings as never);
    /** The read instant moves with the clock; every other byte (and the ETag) must not. */
    const readAt = (read: unknown) => JSON.stringify(read).replace(/"as_of_utc_ms":\d+/g, '"as_of_utc_ms":"<read instant>"');
    const before = readAt(await offService.profile({ actorUserId: USER }, WS, ALPHA, undefined));
    await onService.acceptRecord({ actorUserId: USER }, WS, proposed, { idempotency_key: "s10b2-off-accept-0001" });
    const idea = await onService.createCoreEntry({ actorUserId: USER }, WS, ALPHA, { kind: "CORE_IDEA", text: "idea", refs: [], session_id: null,
      idempotency_key: "s10b2-off-core-00001" });
    await onService.approveCore({ actorUserId: USER }, WS, ALPHA, { expected_core_revision: null, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [],
      idempotency_key: "s10b2-off-approve-001" });
    const after = readAt(await offService.profile({ actorUserId: USER }, WS, ALPHA, undefined));
    expect(after).toBe(before);
    expect(after).not.toMatch(/"accepted"|"core"|"RECORDED"/);
    expect((await offService.readForTool({ actorUserId: USER }, WS, ALPHA)) as object).not.toHaveProperty("core");
  });
});

// S11-B2 (DX-300) rows: send-kind affordances (BR-114) and the ANX-01 catalog (F6-06) with their flags off. Modules load inside the block.
describe("AI Native S11-B2 · send kinds and the ANX-01 catalog with their flags off (DX-300)", () => {
  it("FEATURE_AI_NATIVE_CONTEXT_V1 off: no send kind is published whatever the family flags; snapshot, activity and ETag unchanged", async () => {
    const wiring = (config: Record<string, string>) => {
      const store = new AiNativeMemoryStore();
      store.addMember(WS_A, ACTOR_A.actorUserId);
      const clock = new StepClock();
      const fanout = new AiNativeEventsFanout();
      const gateway = new AgentGateway(store, new FixtureBridge(), fanout, clock, new AiNativeToolExecutor(null));
      const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" } as never);
      const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, config as never);
      const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
      return conversation(sessions, messages, worker, clock, ["Is the gate timing different?"]);
    };
    const bare = await wiring({ FEATURE_AI_NATIVE_CONTEXT_V1: "false" });
    const families = await wiring({ FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true",
      FEATURE_AI_NATIVE_EXPERIMENTS: "true" });
    expect(normalized(families.snapshot)).toBe(normalized(bare.snapshot));
    expect(normalized(families.activity)).toBe(normalized(bare.activity));
    expect(families.etags).toEqual(bare.etags);
    expect((families.snapshot as { available_actions: { action_id: string }[] }).available_actions.map((row) => row.action_id))
      .toEqual(["conversation.send", "context.update", "tasks.control", "interactions.reply", "navigation.resolve"]);
  });

  it("an ANX-01 compile whose config does not say FEATURE_AI_NATIVE_ANALYSIS=false offers the aa9a9939 list (toolsForMode) byte for byte", async () => {
    const { toolsForConfig } = await import("../src/ai-native/gateway/policy");
    for (const mode of ["ASK", "BUILD"] as const) {
      expect(toolsForConfig(mode, {})).toEqual(toolsForMode(mode));
      expect(toolsForConfig(mode, { FEATURE_AI_NATIVE_ANALYSIS: "true" })).toEqual(toolsForMode(mode));
    }
  });
});

// S11-B3 (append only; dynamic imports keep the rows above untouched): the worker runtime leaves every flag-off path as it was at 5939a3a5.
describe("AI Native S11-B3 · flags off keep the S10 worker runtime (DX-300)", () => {
  it("binds the unavailable transport with the analysis and preview flags off even with an artifact root; the file transport only with one of them on", async () => {
    const { AI_NATIVE_ANALYSIS_TRANSPORT } = await import("../src/ai-native/analysis/analysis.ports");
    const root = "/tmp/ai-native-s11b3-flag-off-root";
    const off = await boot({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "false", FEATURE_AI_NATIVE_PREVIEW: "false" }, { AI_NATIVE_ARTIFACT_ROOT: root });
    const on = await boot({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true" }, { AI_NATIVE_ARTIFACT_ROOT: root });
    const none = await boot({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true" }, { AI_NATIVE_ARTIFACT_ROOT: "" });
    try {
      const nameOf = (booted: Booted) => (booted.app.get(AI_NATIVE_ANALYSIS_TRANSPORT) as { name: string; available(): boolean });
      expect(nameOf(off).name).toBe("UNAVAILABLE");
      expect(nameOf(none).name).toBe("UNAVAILABLE");
      expect([nameOf(on).name, nameOf(on).available()]).toEqual(["FILE_STAGING", false]); // no worker heartbeat: create keeps its 503
    } finally {
      await close(off);
      await close(on);
      await close(none);
    }
  }, 60_000);

  it("FEATURE_AI_NATIVE_PREVIEW off: a preview attempt transition appends no event (the S10 behaviour)", async () => {
    const { AiNativeAnalysisEvents } = await import("../src/ai-native/analysis/analysis.events");
    const { AiNativeAnalysisMemoryStore } = await import("../src/ai-native/analysis/analysis.store");
    const s9 = s7Wiring();
    const session = (await s9.sessions.create(ACTOR_A, { workspace_id: WS_A, mode: "ASK", idempotency_key: "flagoff-s11b3-0001" }, WS_A)).session;
    const analyses = new AiNativeAnalysisMemoryStore();
    analyses.state.analyses.push({ analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS_A, session_id: session.session_id, task_id: null, actor_user_id: ACTOR_A.actorUserId,
      origin: "USER", kind: "ALPHA_PREVIEW" as never, definition_version: "alpha_preview.v1", spec: {} as never, spec_digest: `sha256:${"a".repeat(64)}`,
      code_digest: `sha256:${"b".repeat(64)}`, binding_ref: null, source_kind: "FIXTURE", labels_allowed: false, estimate: {} as never, allowance_grant_ref: null,
      idempotency_key: null, created_at_utc_ms: 1 });
    analyses.state.states.push({ attempt_id: "ana_aaaaaaaaaaaaaaaaaaaa", seq: 1, analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", ordinal: 1, runner: "WORKER", fencing_token: 1,
      status: "QUEUED", reason_code: null, detail: null, at_utc_ms: 1 });
    const authoring = { withSystem: async (work: (tx: unknown) => Promise<unknown>) => work({ previewByAnalysis: async () => ({ preview_id: "pv_aaaaaaaaaaaaaaaaaaaa",
      draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", session_id: session.session_id, actor_user_id: ACTOR_A.actorUserId, workspace_id: WS_A }) }) };
    const events = new AiNativeAnalysisEvents(analyses, s9.clock, { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_PREVIEW: "false" } as never,
      s9.store, new AiNativeEventsFanout(), authoring as never);
    const before = await s9.sessions.activity(ACTOR_A, session.session_id, { after_seq: 0, limit: 200 });
    expect(await events.attemptChanged("ana_aaaaaaaaaaaaaaaaaaaa")).toBeNull();
    expect((await s9.sessions.activity(ACTOR_A, session.session_id, { after_seq: 0, limit: 200 })).body.items).toEqual(before.body.items);
  });
});

// S11-B5 (BR-76, DX-300) · the batch flag off reads the S10 bytes even when
// continuation rows exist (no `continuation` on the detail, the same ETag).
// Modules load inside the block so the imports above stay as they were.
describe("AI Native S11-B5 · batch off: continuation rows leave the experiment read as it was", () => {
  const WS = "ws_s11_b5_off";
  const USER = "usr_s11_b5_off";

  it("FEATURE_AI_NATIVE_BATCH=false: the detail body and ETag are byte-identical before and after a START row; no continuation key", async () => {
    const m = {
      store: await import("../src/ai-native/experiments/experiments.memory-store"),
      service: await import("../src/ai-native/experiments/experiments.service"),
      imported: await import("../src/research/imported-alpha.profile"),
    };
    const memory = new m.store.AiNativeExperimentsMemoryStore();
    memory.addMember(WS, USER);
    const clock = new StepClock();
    const ALPHA = { alpha_id: "a_s11b5_off", alpha_version_id: "av_s11b5_off_1_0_0" };
    const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
    const profile = m.imported.IMPORTED_ALPHA_PROFILE as { engine_release_id: string; execution_route: string };
    const compiler = {
      facts: async () => ({ source: { kind: "REGISTERED", ...ALPHA, built_in: false }, configDigest: "a".repeat(64), baseline: null,
        parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } },
        setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [], engine_release_id: profile.engine_release_id,
          execution_route: profile.execution_route, protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1,
          seed_policy: "REQUIRED" }] } }),
      verifyReuse: async () => [],
    };
    const base = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
      AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
      AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9, AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000 };
    const on = new m.service.AiNativeExperimentsService(memory, clock, { ...base, FEATURE_AI_NATIVE_BATCH: "true" } as never, compiler as never, null, null, null);
    const off = new m.service.AiNativeExperimentsService(memory, clock, { ...base, FEATURE_AI_NATIVE_BATCH: "false" } as never, compiler as never, null, null, null);
    const user = { userId: USER } as never;
    const actor = { actorUserId: USER, workspaceId: WS };
    const { result } = await on.create(user, actor, { question: "Does RSI 9 beat RSI 14?", idempotency_key: "s11b5-off-create-01" });
    const interval = (start: string, end: string) => ({ start, end_exclusive: end });
    const windows = { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
      holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") };
    const { plan } = await on.compile(user, actor, result.experiment.experiment_id, { expected_head_plan_revision_id: null, idempotency_key: "s11b5-off-compile-1",
      spec: { kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
        configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: null }, { config_key: "b", source, pins: { rsi_length: 9 }, label: null }],
        window_sets: [{ window_key: "w1", windows }], baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null } });
    const read = async () => JSON.stringify(await off.get(actor, result.experiment.experiment_id)).replace(/"as_of_utc_ms":\d+/g, '"as_of_utc_ms":"<read instant>"');
    const before = await read();
    memory.state.continuations!.push({ continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS, experiment_id: result.experiment.experiment_id,
      approval_id: "apv_aaaaaaaaaaaaaaaaaaaa", plan_revision_id: plan.plan_revision_id, seq: 1, action: "START", reason_code: null, actor_user_id: USER, at_utc_ms: 1 });
    const after = await read();
    expect(after).toBe(before);
    expect(after).not.toMatch(/"continuation"/);
    expect(JSON.stringify(await on.get(actor, result.experiment.experiment_id))).toMatch(/"continuation":\{/);
  });
});

// S11-B1 (BR-115, BR-60; DX-300) · append only: the analysis flag off refuses an ANALYSIS draft origin before any read or write, and the
// preview flag off leaves the contract read without preview pins (no preview store touched); dynamic imports keep the rows above untouched.
describe("AI Native S11-B1 · ANALYSIS origin and contract read with their flags off (DX-300)", () => {
  it("FEATURE_AI_NATIVE_ANALYSIS off: an ANALYSIS origin answers 404 AI_NATIVE_ANALYSIS_NOT_ENABLED, reads no analysis and creates nothing", async () => {
    const { AiNativeDraftsMemoryStore } = await import("../src/ai-native/drafts/drafts.memory-store");
    const { AiNativeDraftsService } = await import("../src/ai-native/drafts/drafts.service");
    const { AiNativeDraftTemplates } = await import("../src/ai-native/drafts/templates");
    const { AiNativeError } = await import("../src/ai-native/ai-native.error");
    const store = new AiNativeDraftsMemoryStore();
    store.addMember(WS_A, ACTOR_A.actorUserId);
    let reads = 0;
    const lookup = { attempt: async () => { reads += 1; return null; } };
    const drafts = new AiNativeDraftsService(store, new StepClock(), { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_ANALYSIS: "false" } as never,
      new AiNativeDraftTemplates(), null, null, null, null, null, lookup);
    const refused = await drafts.create({ ...ACTOR_A, workspaceId: WS_A }, { origin: { kind: "ANALYSIS", analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", attempt_ordinal: 1 },
      idempotency_key: "flagoff-s11b1-0001" }).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(AiNativeError);
    expect([(refused as InstanceType<typeof AiNativeError>).code, (refused as InstanceType<typeof AiNativeError>).status, reads]).toEqual(["AI_NATIVE_ANALYSIS_NOT_ENABLED", 404, 0]);
    expect(store.state.drafts).toEqual([]);
    expect(store.state.receipts).toEqual([]);
  });

  it("FEATURE_AI_NATIVE_PREVIEW off: the contract read invents no pin and says pins_source NOT_READ", async () => {
    const { AiNativeDraftsMemoryStore } = await import("../src/ai-native/drafts/drafts.memory-store");
    const { AiNativeDraftsService } = await import("../src/ai-native/drafts/drafts.service");
    const { AiNativeDraftTemplates } = await import("../src/ai-native/drafts/templates");
    const store = new AiNativeDraftsMemoryStore();
    store.addMember(WS_A, ACTOR_A.actorUserId);
    let asked = 0;
    const previews = { axis: async () => null, latestPins: async () => { asked += 1; return null; } };
    const drafts = new AiNativeDraftsService(store, new StepClock(), { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "true" } as never,
      new AiNativeDraftTemplates(), null, null, null, null, previews);
    const actor = { ...ACTOR_A, workspaceId: WS_A };
    const { draft } = await drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, idempotency_key: "flagoff-s11b1-0002" });
    const read = await drafts.contract(actor, draft.draft_id, draft.head.revision_id);
    // The port answers null while previews are off (`AiNativePreviewService.latestPins`); the read says so and invents no pin.
    expect([read.pins_source, asked]).toEqual(["NOT_READ", 1]);
    expect(read.parameters.every((row) => row.user_selected === null && row.suggested === null)).toBe(true);
  });
});

// S11-C2 (DX-300) · append only; dynamic imports keep the rows above untouched: with every flag at its default the provider boundary work
// leaves no trace (no cache invalidation row, the S10 BRANCH control reason), and FEATURE_AI_NATIVE_PROVIDER off keeps the S7 raw bridge
// (the test adapter as the raw port: no boundary, no binding, no invalidation even for AUTH_REVOKED).
describe("AI Native S11-C2 · provider boundary and branch follow-ups with their flags off (DX-300)", () => {
  it("FEATURE_AI_NATIVE_BRANCHES off: tasks.control BRANCH keeps BRANCH_NOT_AVAILABLE", async () => {
    const { conformanceHarness } = await import("../src/ai-native/provider/conformance/harness");
    const { ProviderTestAdapter } = await import("../src/ai-native/provider/conformance/test-adapter");
    const adapter = new ProviderTestAdapter(() => [{ event: "turn.started", payload: {} }, { event: "turn.completed", payload: { terminal_reason: "END_TURN",
      pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] } }]);
    const h = conformanceHarness({ adapter });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "hello");
    await h.worker.drain();
    const result = await h.messages.control(h.actor, sent.task.task_id, { control: "BRANCH", idempotency_key: "flagoff-s11c2-0001" });
    expect([result.applied, result.reason_code]).toEqual([false, "BRANCH_NOT_AVAILABLE"]);
  });

  it("FEATURE_AI_NATIVE_PROVIDER off: the raw port gets the turn, no binding and no shared invalidation is written, even for AUTH_REVOKED", async () => {
    const { conformanceHarness } = await import("../src/ai-native/provider/conformance/harness");
    const { ProviderTestAdapter } = await import("../src/ai-native/provider/conformance/test-adapter");
    const adapter = new ProviderTestAdapter(() => [{ event: "turn.started", payload: {} }, { event: "turn.failed", payload: { error: { schema_version: "ai_native.agent_bridge.error.v1",
      code: "AUTH_REVOKED", retryable: false, consumer_action: "RECONNECT_CONNECTION", side_effect_state: "NONE_DISPATCHED", auto_fallback: false, retry_after_seconds: null,
      message_safe: "scripted" } } }]);
    const h = conformanceHarness({ adapter, provider: false });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "hello");
    await h.worker.drain();
    expect(h.store.state.tasks[sent.task.task_id]?.state).toBe("FAILED");
    expect(h.providerStore.state.bindings).toEqual([]);
    expect(h.providerStore.state.invalidations).toEqual([]);
    expect(adapter.calls).toContain("startTurn");
  });
});

// S11-C3 (BR-108; DX-300) · append only: with FEATURE_AI_NATIVE off the whole app records no operations metric on any AI Native route (the
// observation points live behind the flags already); a dynamic import keeps the rows above untouched.
describe("AI Native S11-C3 · the ops metrics registry with the module flag off (DX-300)", () => {
  it("every mounted AI Native route answers with FEATURE_AI_NATIVE off and the registry keeps zero observations", async () => {
    const { AI_NATIVE_OPS_METRICS } = await import("../src/ai-native/metrics/ops-metrics");
    AI_NATIVE_OPS_METRICS.reset();
    const booted = await boot({ FEATURE_AI_NATIVE: "false" });
    try {
      for (const route of aiNativeRoutes()) await call(booted, route, "req-s11c3-flag-off");
      expect(AI_NATIVE_OPS_METRICS.snapshot().observations).toBe(0);
    } finally {
      await close(booted);
    }
  });
});

// S11-C1 (DX-300) · append only: with FEATURE_AI_NATIVE_CONTEXT_V1 off the S11-C1 packs, scope packs, context ledger and lexical flush stay out;
// dynamic imports keep the rows above untouched.
describe("AI Native S11-C1 · context v1 off keeps the S10 packs, plans and lexical terms (DX-300)", () => {
  it("FEATURE_AI_NATIVE_CONTEXT_V1 off: core-policy:0.1.0 alone whatever the scope or route; the planner is off; observed terms stay in process", async () => {
    const { selectPacks } = await import("../src/ai-native/context/packs/select");
    const { AiNativeContextPlanner } = await import("../src/ai-native/context/context-planner");
    const { AiNativeLexicalIndex, AiNativeLexicalMemoryStore } = await import("../src/ai-native/context/readers/lexical-index");
    for (const evaluationScope of ["CAUSAL", "RETROSPECTIVE"] as const) {
      expect(selectPacks({ contextV1: false, taskKind: "AUTHORING", route: "BUILTIN_DELTA_RSI_V1", hasOutcomeUnknownCommand: true, evaluationScope }))
        .toMatchObject({ instruction: { ref: "core-policy:0.1.0" }, skills: [], runtime: null });
    }
    expect(new AiNativeContextPlanner({} as never, { FEATURE_AI_NATIVE_CONTEXT_V1: "false" } as never).enabled()).toBe(false);
    const store = new AiNativeLexicalMemoryStore();
    const source = { kind: "REAL" as const, operationId: "researchRunLibraryListV1", probe: async () => ({ watermarkUtcMs: 1, fingerprintInput: {} }),
      snapshot: async () => ({ watermarkUtcMs: 1, fingerprintInput: {}, entries: [], complete: true }) };
    const index = new AiNativeLexicalIndex(store, source, { isMember: async () => true } as never, undefined, { FEATURE_AI_NATIVE_CONTEXT_V1: "false" } as never);
    index.observe(WS_A, [{ kind: "PARAMETER", term: "lookback_days", source_operation: "researchSearchDetailGetV1", run_id: null }]);
    await index.beforeApplicationShutdown();
    expect(store.terms.size).toBe(0);
  });
});

describe("AI Native S11-C4 · readout off keeps the S10 evidence axis and context patch (BR-34, F5-30)", () => {
  const RUN_C4 = "rrun_0c40000000000000000000000000c4c4";
  async function wiring(readout: { memory: boolean; config: Record<string, string> | null }) {
    const store = new AiNativeMemoryStore();
    store.addMember(WS_A, ACTOR_A.actorUserId);
    const clock = new StepClock();
    // The memory axis answers null with the readout off (`AiNativeMemoryAxis.read`); the S10 wiring has no reader at all.
    const memory = readout.memory ? { read: async () => null } : null;
    const sessions = new AiNativeSessionService(store, new AiNativeEventsFanout(), clock, undefined, null, null, null, null, memory as never, readout.config as never);
    const session = (await sessions.create(ACTOR_A, { workspace_id: WS_A, mode: "ASK", idempotency_key: "flagoff-s11c4-0001",
      initial_context: { refs: [{ ref_kind: "RUN", ref: RUN_C4 }] } } as never, WS_A)).session;
    await store.withActor(ACTOR_A, "write", (tx) => tx.appendEvents(session.session_id, [{ task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
      payload: { tool_call_id: "tc_s11c4flagoff00000001", outcome: "SUCCEEDED", summary: "evidence read", card: { kind: "READ_RECEIPT", operation_id: "researchEvidenceHubGetV1",
        group: "evidence_claims", source_kind: "REAL", ref: { run_id: RUN_C4 }, read_at_utc_ms: 1, complete: true, continuation: null, truncated: false } } }], clock.now()));
    clock.t = 1_793_000_000_000;
    const snapshot = await sessions.snapshot(ACTOR_A, session.session_id, "view_main");
    return { sessions, store, session_id: session.session_id, body: snapshot.body, etag: snapshot.etag.replace(/[0-9a-f]{16,}/g, "<d>") };
  }

  it("FEATURE_AI_NATIVE_READOUT off: a persisted evidence receipt leaves the snapshot body and ETag of the S10 wiring byte for byte; a lane patch is the strict 400 and writes nothing", async () => {
    const s10 = await wiring({ memory: false, config: null });
    const off = await wiring({ memory: true, config: { FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_READOUT: "false" } });
    expect(normalized(off.body)).toBe(normalized(s10.body));
    expect(off.etag).toBe(s10.etag);
    expect([off.body.axes.evidence, off.body.selected.lane, "evidence_detail" in off.body.axes]).toEqual(["UNBOUND", null, false]);
    for (const w of [s10, off]) {
      const refused = await w.sessions.patchContext(ACTOR_A, w.session_id, { expected_revision: w.body.context.revision, lane: "CURRENT_SOURCE" } as never)
        .then(() => null, (error: { code?: string; status?: number }) => [error.code, error.status]);
      expect(refused).toEqual(["AI_NATIVE_CONTEXT_INVALID", 400]);
      expect((await w.sessions.snapshot(ACTOR_A, w.session_id, "view_main")).body.context.revision).toBe(w.body.context.revision);
    }
  });
});

// S11-E1 (DX-300) · append only; dynamic imports keep the rows above untouched: with FEATURE_AI_NATIVE_CONTEXT_V1 off the evidence reader is the
// S10 binding (no cache) and a send's attachments never reach a plan; with FEATURE_AI_NATIVE off no AI Native repository write is counted and the
// ops metrics read is the typed 404 before the session lookup (matrix above, GATE_CHAINS row).
describe("AI Native S11-E1 · evidence cache, context items and the ops read with their flags off (DX-300)", () => {
  it("FEATURE_AI_NATIVE_CONTEXT_V1 off: the module binds the S10 evidence reader itself; the planner is off, so attachments stay out of every plan", async () => {
    const { evidenceReaderFor } = await import("../src/ai-native/context/evidence-cache-reader");
    const { ResearchEvidenceReader } = await import("../src/ai-native/context/evidence-reader");
    const research = Object.create(ResearchEvidenceReader.prototype) as InstanceType<typeof ResearchEvidenceReader>;
    Object.defineProperty(research, "kind", { value: "REAL" });
    expect(evidenceReaderFor({ FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false", FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, research, { isMember: async () => true })).toBe(research);
    const { AiNativeContextPlanner } = await import("../src/ai-native/context/context-planner");
    expect(new AiNativeContextPlanner({} as never, { FEATURE_AI_NATIVE_CONTEXT_V1: "false" } as never).enabled()).toBe(false);
  });

  it("FEATURE_AI_NATIVE off: every mounted AI Native route answers and the registry counts no repository write", async () => {
    const { AI_NATIVE_OPS_METRICS } = await import("../src/ai-native/metrics/ops-metrics");
    AI_NATIVE_OPS_METRICS.reset();
    const booted = await boot({ FEATURE_AI_NATIVE: "false" });
    try {
      for (const route of aiNativeRoutes()) {
        const { response } = await call(booted, route, "req-s11e1-flag-off");
        if (route.pattern.endsWith("/ops/metrics")) expect([response.statusCode, response.json().error?.code]).toEqual([404, "AI_NATIVE_NOT_ENABLED"]);
      }
      expect(AI_NATIVE_OPS_METRICS.snapshot().counters).toEqual([]);
    } finally {
      await close(booted);
    }
  });
});

// S11-F1 (DX-300) · append only: with FEATURE_AI_NATIVE_CONTEXT_V1 off the brief routes answer their typed 404 before the session lookup and the
// snapshot carries no effort level; with FEATURE_AI_NATIVE_READOUT off the baseline comparability read is the readout's typed 404 (GATE_CHAINS rows).
describe("AI Native S11-F1 · brief, baseline comparability and effort level with their flags off (DX-300)", () => {
  it("context v1 off: brief read / save 404 AI_NATIVE_CONTEXT_V1_NOT_ENABLED without a database touch; readout off: baseline 404 AI_NATIVE_READOUT_NOT_ENABLED", async () => {
    for (const [flag, code, suffixes] of [["FEATURE_AI_NATIVE_CONTEXT_V1", "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", ["/brief", "/brief/revisions"]],
      ["FEATURE_AI_NATIVE_READOUT", "AI_NATIVE_READOUT_NOT_ENABLED", ["/baseline-comparability"]]] as const) {
      const booted = await boot({ ...ALL_ON, [flag]: "false" });
      try {
        const routes = aiNativeRoutes().filter((route) => suffixes.some((suffix) => route.pattern.endsWith(suffix)));
        expect(routes, flag).toHaveLength(suffixes.length);
        for (const route of routes) {
          const { response, touched } = await call(booted, route, "req-s11f1-flag-off");
          expect([response.statusCode, response.json().error?.code, touched], route.pattern).toEqual([404, code, 0]);
        }
      } finally {
        await close(booted);
      }
    }
  });

  it("context v1 off: the session snapshot has no effort_level (the S11-E1 snapshot byte for byte)", async () => {
    const { AiNativeMemoryStore } = await import("../src/ai-native/session.memory-store");
    const { AiNativeSessionService } = await import("../src/ai-native/session.service");
    const { AiNativeEventsFanout } = await import("../src/ai-native/events.fanout");
    const { AiNativeClock } = await import("../src/ai-native/clock");
    const store = new AiNativeMemoryStore();
    store.addMember("ws_s11f1_off", "usr_s11f1_off");
    const plans = { planKind: async () => ({ plan_revision_id: `pl_${"a".repeat(20)}`, kind: "BATCH" as const }) };
    const off = new AiNativeSessionService(store, new AiNativeEventsFanout(), new AiNativeClock(), undefined, null, null, null, null, null,
      { FEATURE_AI_NATIVE_CONTEXT_V1: "false" } as never, null, null, null, plans as never);
    const plain = new AiNativeSessionService(store, new AiNativeEventsFanout(), new AiNativeClock(), undefined, null, null, null, null, null,
      { FEATURE_AI_NATIVE_CONTEXT_V1: "false" } as never);
    const created = await off.create({ actorUserId: "usr_s11f1_off" }, { workspace_id: "ws_s11f1_off", mode: "ASK", idempotency_key: "s11f1-off-00000001" }, "ws_s11f1_off");
    const withReader = await off.snapshot({ actorUserId: "usr_s11f1_off" }, created.session.session_id, null);
    const without = await plain.snapshot({ actorUserId: "usr_s11f1_off" }, created.session.session_id, null);
    expect("effort_level" in withReader.body.axes).toBe(false);
    expect(withReader.etag).toBe(without.etag);
    expect({ ...withReader.body, server_time_utc_ms: 0, observed_at_utc_ms: 0 }).toEqual({ ...without.body, server_time_utc_ms: 0, observed_at_utc_ms: 0 });
  });
});

// S11-K1 (DX-300) · append only: research.diagnose is in no ANX-01 catalog and needs context v1 + the readout flag at the gateway; with the readout
// flag off the profile carries no hypotheses fields (the S2 body byte for byte); the alpha context block and the budget authority exist only in v1 plans.
describe("AI Native S11-K1 · research.diagnose, profile hypotheses and the alpha context with their flags off (DX-300)", () => {
  it("no ANX-01 list offers research.diagnose; the gateway refuses it TOOL_NOT_ENABLED without context v1 or the readout flag", async () => {
    const policy = await import("../src/ai-native/gateway/policy");
    for (const mode of ["ASK", "BUILD"] as const) {
      for (const kind of [null, "CHAT", "ANALYSIS", "EXPERIMENT", "REVIEW"] as const) {
        expect(policy.toolsForMode(mode, kind).map((tool) => tool.name), `${mode} ${kind}`).not.toContain("research.diagnose");
        expect(policy.toolsForConfig(mode, { FEATURE_AI_NATIVE_ANALYSIS: "true" }, kind).map((tool) => tool.name)).not.toContain("research.diagnose");
      }
    }
    const check = policy.checkToolCall({ name: "research.diagnose", arguments: { alpha_id: "alpha-demo", intent: "COST_VS_SIGNAL" }, arguments_complete: true }, "ASK", "ANALYSIS");
    for (const flags of [{ FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_READOUT: "true" }, { FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_READOUT: "false" }]) {
      expect(policy.checkToolFlags(check, flags)).toMatchObject({ ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_ENABLED" });
    }
  });

  it("readout off: the profile read has no open_hypotheses / rivals / hypotheses_truncated", async () => {
    const { AiNativeProfileMemoryStore } = await import("../src/ai-native/profile/profile.memory-store");
    const { AiNativeProfileService } = await import("../src/ai-native/profile/profile.service");
    const { AiNativeClock } = await import("../src/ai-native/clock");
    const store = new AiNativeProfileMemoryStore();
    store.addMember("ws_s11k1_off", "usr_s11k1_off");
    const off = new AiNativeProfileService(store, new AiNativeClock(), undefined, { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "false" } as never);
    const body = (await off.profile({ actorUserId: "usr_s11k1_off" }, "ws_s11k1_off", "alpha-demo", undefined)).body;
    for (const key of ["open_hypotheses", "rivals", "hypotheses_truncated", "strengths", "core"]) expect(key in body, key).toBe(false);
  });
});

// S11-K2 (DX-300) · append only; dynamic imports keep the rows above untouched: with FEATURE_AI_NATIVE off the question card expiry sweep
// (A: 5.5) reads and writes nothing whatever the TTL, so the turn worker's tick is the S10 tick; no route is added (the totals stay).
describe("AI Native S11-K2 · question card expiry with the module flag off (DX-300)", () => {
  it("FEATURE_AI_NATIVE off: the sweep touches no store and publishes nothing, even with a TTL set; TTL 0 is off with the flag on too", async () => {
    const { AiNativeInteractionExpiry } = await import("../src/ai-native/gateway/interaction-expiry");
    const { AiNativeEventsFanout } = await import("../src/ai-native/events.fanout");
    const fanout = new AiNativeEventsFanout();
    let published = 0;
    fanout.publish = () => { published += 1; };
    const untouched = { withSystem: () => { throw new Error("no store access with the flag off"); }, withActor: () => { throw new Error("no store access with the flag off"); } };
    const released: string[] = [];
    const release = { releaseExpired: async (attemptId: string) => { released.push(attemptId); } };
    for (const config of [{ FEATURE_AI_NATIVE: "false", AI_NATIVE_INTERACTION_TTL_MS: 60_000 }, { FEATURE_AI_NATIVE: "false", AI_NATIVE_INTERACTION_TTL_MS: 86_400_000 },
      { FEATURE_AI_NATIVE: "true", AI_NATIVE_INTERACTION_TTL_MS: 0 }]) {
      const expiry = new AiNativeInteractionExpiry(untouched as never, fanout, config as never, release);
      expect(expiry.ttlMs()).toBe(0);
      expect(await expiry.sweep(Date.now() + 365 * 86_400_000)).toBe(0);
    }
    expect(published).toBe(0);
    expect(released).toEqual([]);
  });
});
