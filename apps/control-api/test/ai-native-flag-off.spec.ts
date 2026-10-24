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

/** The 20 AI Native flags in `config.ts` order (asserted against the parsed config below). */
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

  it("lists the 20 flags in config.ts order, every one defaulting to false", () => {
    const parsed = Object.keys(testConfig()).filter((key) => key.startsWith("FEATURE_AI_NATIVE"));
    expect(parsed).toEqual([...AI_NATIVE_FLAGS]);
    const defaults = testConfig() as unknown as Record<string, string>;
    expect(AI_NATIVE_FLAGS.every((flag) => defaults[flag] === "false")).toBe(true);
    expect(matrix).toHaveLength(21);
  });

  it("enumerates every mounted AI Native route from the controllers and has a gate chain for each controller", () => {
    expect(new Set(routes.map((route) => route.controller))).toEqual(new Set(Object.keys(GATE_CHAINS)));
    expect(AI_NATIVE_CONTROLLERS.map((controller) => controller.name).sort()).toEqual(Object.keys(GATE_CHAINS).sort());
    const fastify = allOn.app.getHttpAdapter().getInstance();
    for (const route of routes) {
      expect(fastify.hasRoute({ method: route.method, url: route.pattern }), `${route.method} ${route.pattern}`).toBe(true);
    }
    expect(new Set(routes.map((route) => `${route.method} ${route.pattern}`)).size).toBe(routes.length);
    expect(routes.length).toBe(76);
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

  it("answers the typed 404 on exactly the gated routes for each of the 21 boots, before the session lookup and without a database touch, and never changes the route table", async () => {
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
    for (const flag of ["FEATURE_AI_NATIVE_FIXTURE_BRIDGE", "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE", "FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER", "FEATURE_AI_NATIVE_FIXTURE_RUNS",
      "FEATURE_AI_NATIVE_CONTEXT_V1"] as const) {
      expect(gatedBy[`${flag}=false`], flag).toEqual([]);
    }
    expect(gatedBy["ALL_ON"]).toEqual([]);
    expect(gatedBy["FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true (fixture bridge off)"]).toEqual([]);
    expect(gatedBy["FEATURE_AI_NATIVE=false"]).toHaveLength(routes.length);
    // Counts per flag (the report's flag table).
    const counts = Object.fromEntries(Object.entries(gatedBy).map(([label, list]) => [label, list.length]));
    expect(counts).toEqual({
      "ALL_ON": 0,
      "FEATURE_AI_NATIVE=false": 76,
      "FEATURE_AI_NATIVE_FIXTURE_BRIDGE=false": 0,
      "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE=false": 0,
      "FEATURE_AI_NATIVE_ANALYSIS=false": 10,
      "FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=false": 0,
      "FEATURE_AI_NATIVE_DRAFTS=false": 19,
      "FEATURE_AI_NATIVE_PREVIEW=false": 3,
      "FEATURE_AI_NATIVE_AUTHORING=false": 5,
      "FEATURE_AI_NATIVE_EXPERIMENTS=false": 15,
      "FEATURE_AI_NATIVE_DISPATCH=false": 3,
      "FEATURE_AI_NATIVE_FIXTURE_RUNS=false": 0,
      "FEATURE_AI_NATIVE_BATCH=false": 5,
      "FEATURE_AI_NATIVE_RUN_CANCEL=false": 1,
      "FEATURE_AI_NATIVE_READOUT=false": 8,
      "FEATURE_AI_NATIVE_REVIEWS=false": 2,
      "FEATURE_AI_NATIVE_CONTEXT_V1=false": 0,
      "FEATURE_AI_NATIVE_CAPSULES=false": 2,
      "FEATURE_AI_NATIVE_PROVIDER=false": 5,
      "FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true (fixture bridge off)": 0,
      "FEATURE_AI_NATIVE_USAGE_V2=false": 1,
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
