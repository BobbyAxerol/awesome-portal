/**
 * S12-P2B · A2 §13.7 server-side user preferences and P1-C D5 workspace
 * binding, without a database.
 *
 * Proves: preferences are keyed by the authenticated user (user B never reads
 * or replays user A's revision; the ETag folds the user id in), a save is a
 * gapless revision against the revision read (CAS, replay, typed 409 with the
 * current seq, idempotency conflict), a budget default above today's limit is
 * a typed 422 and a lowered limit reads clamped, a model profile is saved only
 * when the capability read admits it and reads ADMITTED / NOT_ADMITTED /
 * UNKNOWN from the last read without a bridge call, preferences grant nothing,
 * the routes answer `private, no-store` with a 304 on a match and refuse a
 * write without the CSRF proof; the zod schemas and the hand-patched OpenAPI
 * document agree. Workspace binding: a session create or list naming another
 * workspace than the Portal session's is the neutral 404 and writes nothing.
 * The new modules are imported dynamically (the failing-first run has them
 * missing).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import * as memoryContract from "../src/ai-native/memory/memory.contract";
import * as contract from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string; parameters?: Array<{ $ref: string }> }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};

const contractModule = () => import("../src/ai-native/preferences/preferences.contract");
const serviceModule = () => import("../src/ai-native/preferences/preferences.service");
const storeModule = () => import("../src/ai-native/preferences/preferences.store");
const controllerModule = () => import("../src/ai-native/preferences/preferences.controller");

const WS_A = "ws_p2b_a";
const WS_B = "ws_p2b_b";
const USER_A = "usr_p2b_a";
const USER_B = "usr_p2b_b";
let keySeq = 0;
const key = (prefix = "p2bpref") => `${prefix}-${String(++keySeq).padStart(8, "0")}`;

class StepClock extends AiNativeClock {
  constructor(public t = 1_792_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

async function refusal(promise: Promise<unknown>): Promise<AiNativeError & { details?: Record<string, unknown> }> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiNativeError);
  return error as AiNativeError & { details?: Record<string, unknown> };
}

const objectOf = (schema: z.ZodTypeAny): z.AnyZodObject => {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  return current as z.AnyZodObject;
};

/** A capability double: `admitted` profiles for each actor; `reads` counts bridge-equivalent reads (a GET must not add one). */
function capabilityDouble(admitted: Record<string, string[]>, enabled = true) {
  const memo = new Map<string, unknown>();
  const double = {
    reads: 0,
    enabled: () => enabled,
    async read(workspaceId: string, actorUserId: string) {
      double.reads += 1;
      const read = { workspaceId, actorUserId, profiles: (admitted[actorUserId] ?? []).map((ref) => ({ admitted: true, profile: { model_profile_ref: ref } })) };
      memo.set(`${workspaceId}|${actorUserId}`, read);
      return read as never;
    },
    lastRead: (workspaceId: string, actorUserId: string) => (memo.get(`${workspaceId}|${actorUserId}`) ?? null) as never,
    select: (read: { profiles: Array<{ admitted: boolean; profile: { model_profile_ref: string } }> }, ref: string | null) => {
      const entry = read.profiles.find((item) => item.admitted && item.profile.model_profile_ref === ref);
      return (entry ? { ok: true, entry, source: "SESSION_PREFERENCE" } : { ok: false, code: "PROVIDER_PROFILE_UNAVAILABLE", preferred: ref, source: "SESSION_PREFERENCE" }) as never;
    },
  };
  return double;
}

async function harness(config: Record<string, string | number> = {}, capabilities: ReturnType<typeof capabilityDouble> | null = null) {
  const { AiNativePreferencesService } = await serviceModule();
  const { AiNativePreferencesMemoryStore } = await storeModule();
  const store = new AiNativePreferencesMemoryStore();
  const clock = new StepClock();
  const service = new AiNativePreferencesService(store, clock, { FEATURE_AI_NATIVE: "true", ...config } as never, capabilities as never);
  return { store, clock, service };
}

async function valuesWith(over: Partial<Record<string, unknown>> = {}) {
  const { AI_NATIVE_EMPTY_PREFERENCE_VALUES } = await contractModule();
  return { ...JSON.parse(JSON.stringify(AI_NATIVE_EMPTY_PREFERENCE_VALUES)), ...over };
}

describe("S12-P2B · user preferences (A2 §13.7)", () => {
  it("reads a never-saved user as seq 0 with every value null, grants NONE and no update time", async () => {
    const h = await harness();
    const { body, etag } = await h.service.read({ actorUserId: USER_A, workspaceId: WS_A });
    const { AiNativeUserPreferencesSchema } = await contractModule();
    expect(AiNativeUserPreferencesSchema.safeParse(body).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeUserPreferences").assert(body);
    expect(body).toMatchObject({ user_id: USER_A, seq: 0, grants: "NONE", updated_at_utc_ms: null, budget_clamped: [],
      model_profile: { ref: null, state: "NOT_SET", reason: null } });
    expect(body.values.layout.context_panel).toBeNull();
    expect(Object.values(body.budget_effective).every((value) => value === null)).toBe(true);
    expect(etag).toBe(body.etag);
  });

  it("saves a gapless revision against the revision read, replays the same key and body, and refuses a reused key with another body", async () => {
    const h = await harness();
    const actor = { actorUserId: USER_A, workspaceId: WS_A };
    const values = await valuesWith({ layout: { context_panel: "COLLAPSED", details_drawer: null, landing: "LOOP_MAP" }, display: { theme: "DARK", density: null, time_zone: "UTC", language: "en" } });
    const k = key();
    const first = await h.service.save(actor, { expected_seq: 0, values, idempotency_key: k });
    expect(first.replayed).toBe(false);
    expect(first.preferences.seq).toBe(1);
    openApiValidator(DOCUMENT, "AiNativeUserPreferencesSaveResult").assert(first);
    const replay = await h.service.save(actor, { expected_seq: 0, values, idempotency_key: k });
    expect(replay.replayed).toBe(true);
    expect(replay.preferences.seq).toBe(1);
    expect(h.store.rows).toHaveLength(1);
    const reused = await refusal(h.service.save(actor, { expected_seq: 0, values: await valuesWith(), idempotency_key: k }));
    expect(reused).toMatchObject({ code: "AI_NATIVE_IDEMPOTENCY_CONFLICT", status: 409 });
    const read = await h.service.read(actor);
    expect(read.body.values.display.theme).toBe("DARK");
    expect(read.body.updated_at_utc_ms).toBe(first.preferences.updated_at_utc_ms);
  });

  it("answers a moved revision with 409 AI_NATIVE_PREFERENCES_REVISION_CONFLICT and the current seq; nothing is written", async () => {
    const h = await harness();
    const actor = { actorUserId: USER_A, workspaceId: WS_A };
    await h.service.save(actor, { expected_seq: 0, values: await valuesWith(), idempotency_key: key() });
    await h.service.save(actor, { expected_seq: 1, values: await valuesWith({ model_profile_ref: null }), idempotency_key: key() });
    const stale = await refusal(h.service.save(actor, { expected_seq: 1, values: await valuesWith(), idempotency_key: key() }));
    expect(stale).toMatchObject({ code: "AI_NATIVE_PREFERENCES_REVISION_CONFLICT", status: 409 });
    expect(stale.details).toEqual({ current_preferences_seq: 2 });
    expect(memoryContract.AiNativeMemoryErrorSchema.safeParse({ error: { code: stale.code, message: stale.message }, request_id: "req_p2b", details: stale.details }).success).toBe(true);
    expect(h.store.rows).toHaveLength(2);
  });

  it("refuses a budget default above today's limit with 422 and the field and limit; a lowered limit reads clamped, never widened", async () => {
    const h = await harness({ AI_NATIVE_BATCH_MAX_NODES: 4 });
    const actor = { actorUserId: USER_A, workspaceId: WS_A };
    const over = await refusal(h.service.save(actor, { expected_seq: 0, idempotency_key: key(),
      values: await valuesWith({ budget_defaults: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: 6 } }) }));
    expect(over).toMatchObject({ code: "AI_NATIVE_PREFERENCE_OUT_OF_LIMIT", status: 422 });
    expect(over.details).toEqual({ field_path: "budget_defaults.batch_max_nodes", limit: 4 });
    expect(h.store.rows).toHaveLength(0);
    // Saved under a limit of 9, read after the deployment lowered it to 3.
    const wide = await harness({ AI_NATIVE_BATCH_MAX_NODES: 9 });
    await wide.service.save(actor, { expected_seq: 0, idempotency_key: key(),
      values: await valuesWith({ budget_defaults: { analysis_cpu_ms: 20_000, analysis_wall_ms: null, analysis_max_bars: 4_096, batch_max_nodes: 8 } }) });
    const { AiNativePreferencesService } = await serviceModule();
    const narrowed = new AiNativePreferencesService(wide.store, wide.clock, { FEATURE_AI_NATIVE: "true", AI_NATIVE_BATCH_MAX_NODES: 3 } as never, null);
    const { body } = await narrowed.read(actor);
    expect(body.values.budget_defaults.batch_max_nodes).toBe(8);
    expect(body.budget_limits.batch_max_nodes).toBe(3);
    expect(body.budget_effective).toEqual({ analysis_cpu_ms: 20_000, analysis_wall_ms: null, analysis_max_bars: 4_096, batch_max_nodes: 3 });
    expect(body.budget_clamped).toEqual(["batch_max_nodes"]);
    // The zod ceiling holds independently of the setting.
    const { AiNativeUserPreferencesSaveRequestSchema } = await contractModule();
    expect(AiNativeUserPreferencesSaveRequestSchema.safeParse({ expected_seq: 0, idempotency_key: key(),
      values: await valuesWith({ budget_defaults: { analysis_cpu_ms: 30_001, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null } }) }).success).toBe(false);
  });

  it("saves a model profile only when the capability read admits it now; a read reports the last read without a bridge call", async () => {
    const caps = capabilityDouble({ [USER_A]: ["anthropic.test:alpha"] });
    const h = await harness({ FEATURE_AI_NATIVE_PROVIDER: "true" }, caps);
    const actor = { actorUserId: USER_A, workspaceId: WS_A };
    const refused = await refusal(h.service.save(actor, { expected_seq: 0, idempotency_key: key(), values: await valuesWith({ model_profile_ref: "anthropic.test:beta" }) }));
    expect(refused).toMatchObject({ code: "PROVIDER_PROFILE_NOT_ADMITTED", status: 409 });
    const saved = await h.service.save(actor, { expected_seq: 0, idempotency_key: key(), values: await valuesWith({ model_profile_ref: "anthropic.test:alpha" }) });
    expect(saved.preferences.model_profile).toEqual({ ref: "anthropic.test:alpha", state: "ADMITTED", reason: null });
    const reads = caps.reads;
    const { body } = await h.service.read(actor);
    expect(body.model_profile.state).toBe("ADMITTED");
    expect(caps.reads).toBe(reads);
    // The same saved ref, read where no capability read exists yet (another workspace): UNKNOWN, never ADMITTED.
    const elsewhere = await h.service.read({ actorUserId: USER_A, workspaceId: WS_B });
    expect(elsewhere.body.model_profile).toEqual({ ref: "anthropic.test:alpha", state: "UNKNOWN", reason: "CAPABILITIES_NOT_READ" });
    // The provider turned off: the saved ref stays, typed UNKNOWN; a non-null save is refused; null is accepted.
    const { AiNativePreferencesService } = await serviceModule();
    const off = new AiNativePreferencesService(h.store, h.clock, { FEATURE_AI_NATIVE: "true" } as never, capabilityDouble({}, false) as never);
    expect((await off.read(actor)).body.model_profile).toEqual({ ref: "anthropic.test:alpha", state: "UNKNOWN", reason: "PROVIDER_NOT_ENABLED" });
    expect(await refusal(off.save(actor, { expected_seq: 1, idempotency_key: key(), values: await valuesWith({ model_profile_ref: "anthropic.test:alpha" }) })))
      .toMatchObject({ code: "PROVIDER_PROFILE_NOT_ADMITTED" });
    expect((await off.save(actor, { expected_seq: 1, idempotency_key: key(), values: await valuesWith() })).preferences.model_profile.state).toBe("NOT_SET");
  });

  it("keeps users apart: B reads seq 0 after A saves, B's key namespace is B's own, and the ETag never validates across users", async () => {
    const h = await harness();
    const a = { actorUserId: USER_A, workspaceId: WS_A };
    const b = { actorUserId: USER_B, workspaceId: WS_A };
    const shared = key();
    await h.service.save(a, { expected_seq: 0, idempotency_key: shared, values: await valuesWith({ display: { theme: "LIGHT", density: "COMPACT", time_zone: null, language: null } }) });
    const readB = await h.service.read(b);
    expect(readB.body).toMatchObject({ user_id: USER_B, seq: 0 });
    expect(readB.body.values.display.theme).toBeNull();
    // The same key under B is B's own first save, not a replay of A's.
    const savedB = await h.service.save(b, { expected_seq: 0, idempotency_key: shared, values: await valuesWith() });
    expect(savedB).toMatchObject({ replayed: false, preferences: { user_id: USER_B, seq: 1 } });
    // Identical values for two users never share an ETag (a logout / switch cannot serve A's cached body to B).
    const c = await harness();
    await c.service.save(a, { expected_seq: 0, idempotency_key: key(), values: await valuesWith() });
    await c.service.save(b, { expected_seq: 0, idempotency_key: key(), values: await valuesWith() });
    expect((await c.service.read(a)).etag).not.toBe((await c.service.read(b)).etag);
    expect(h.store.rows.filter((row) => row.user_id === USER_A)).toHaveLength(1);
  });

  it("answers 404 AI_NATIVE_NOT_ENABLED with the module flag off and writes nothing", async () => {
    const h = await harness({ FEATURE_AI_NATIVE: "false" });
    expect(await refusal(h.service.read({ actorUserId: USER_A, workspaceId: WS_A }))).toMatchObject({ code: "AI_NATIVE_NOT_ENABLED", status: 404 });
    expect(await refusal(h.service.save({ actorUserId: USER_A, workspaceId: WS_A }, { expected_seq: 0, idempotency_key: key(), values: await valuesWith() })))
      .toMatchObject({ code: "AI_NATIVE_NOT_ENABLED", status: 404 });
    expect(h.store.rows).toHaveLength(0);
  });

  it("the routes answer private, no-store with the ETag (304 on a match), read the session's user only, and refuse a write without the CSRF proof", async () => {
    const h = await harness();
    const { AiNativePreferencesController } = await controllerModule();
    const controller = new AiNativePreferencesController(h.service, { PORTAL_PUBLIC_ORIGIN: "https://portal.test" } as never);
    const reply = () => {
      const sent: { code: number; headers: Record<string, string>; body: unknown } = { code: 200, headers: {}, body: undefined };
      const r = {
        header(name: string, value: string) { sent.headers[name.toLowerCase()] = value; return r; },
        code(value: number) { sent.code = value; return r; },
        send(body?: unknown) { sent.body = body; return r; },
      };
      return { r: r as never, sent };
    };
    const request = (over: Record<string, unknown> = {}) => ({ portalUser: { userId: USER_A }, portalWorkspaceId: WS_A, headers: {}, portalSession: { csrfSecretHash: "x" }, ...over }) as never;
    const first = reply();
    await controller.read(request(), first.r, {});
    expect(first.sent.headers["cache-control"]).toBe("private, no-store");
    expect((first.sent.body as { user_id: string }).user_id).toBe(USER_A);
    const etag = first.sent.headers.etag;
    const second = reply();
    await controller.read(request({ headers: { "if-none-match": etag } }), second.r, {});
    expect(second.sent.code).toBe(304);
    expect(await refusal(controller.read(request(), reply().r, { user_id: USER_B }))).toMatchObject({ code: "AI_NATIVE_PREFERENCES_INVALID", status: 400 });
    expect(await refusal(controller.save(request(), reply().r, { expected_seq: 0, idempotency_key: key(), values: await valuesWith() })))
      .toMatchObject({ code: "AI_NATIVE_CSRF_REJECTED", status: 403 });
    expect(h.store.rows).toHaveLength(0);
  });
});

describe("S12-P2B · preferences contract: zod and the hand-patched OpenAPI document agree", () => {
  it("matches key for key and required for required, publishes both routes (the write carries the CSRF header) and the new error codes", async () => {
    const p = await contractModule();
    const SHAPES: [string, z.ZodTypeAny][] = [
      ["AiNativeUserPreferenceValues", p.AiNativeUserPreferenceValuesSchema],
      ["AiNativeUserPreferences", p.AiNativeUserPreferencesSchema],
      ["AiNativeUserPreferencesSaveRequest", p.AiNativeUserPreferencesSaveRequestSchema],
      ["AiNativeUserPreferencesSaveResult", p.AiNativeUserPreferencesSaveResultSchema],
    ];
    for (const [component, schema] of SHAPES) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document!.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      expect([...(document!.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([name]) => name).sort());
    }
    const values = openapi.components.schemas.AiNativeUserPreferenceValues!.properties as Record<string, { properties?: Record<string, unknown> }>;
    for (const group of ["layout", "chart_view", "budget_defaults", "display"] as const) {
      const shape = (p.AiNativeUserPreferenceValuesSchema.shape[group] as z.AnyZodObject).shape;
      expect(Object.keys(values[group]!.properties ?? {}).sort(), group).toEqual(Object.keys(shape).sort());
    }
    const routes: Record<string, [string, string]> = {
      aiNativeUserPreferencesGetV1: ["/api/v1/quantbt/ai-native/preferences", "get"],
      aiNativeUserPreferencesSaveV1: ["/api/v1/quantbt/ai-native/preferences/revisions", "post"],
    };
    for (const [operationId, [path, method]] of Object.entries(routes)) {
      const operation = openapi.paths[path]?.[method];
      expect(operation?.operationId, operationId).toBe(operationId);
      expect((operation?.parameters ?? []).some((parameter) => parameter.$ref === "#/components/parameters/PortalCsrf"), operationId).toBe(method === "post");
    }
    expect(openapi.components.schemas.AiNativeErrorCode!.enum).toEqual([...contract.AI_NATIVE_ERROR_CODES]);
    for (const code of ["AI_NATIVE_PREFERENCES_INVALID", "AI_NATIVE_PREFERENCES_REVISION_CONFLICT", "AI_NATIVE_PREFERENCE_OUT_OF_LIMIT"]) {
      expect(contract.AI_NATIVE_ERROR_CODES as readonly string[], code).toContain(code);
    }
    const details = objectOf(memoryContract.AiNativeMemoryErrorSchema).shape.details as z.ZodOptional<z.AnyZodObject>;
    expect(Object.keys(details.unwrap().shape)).toEqual(expect.arrayContaining(["current_preferences_seq", "limit", "field_path"]));
  });
});

describe("S12-P2B · workspace binding (P1-C D5, DX-P2B-06)", () => {
  function sessions() {
    const store = new AiNativeMemoryStore();
    store.addMember(WS_A, USER_A);
    store.addMember(WS_B, USER_A);
    const service = new AiNativeSessionService(store, new AiNativeEventsFanout(), new StepClock());
    return { store, service };
  }

  it("creates and lists sessions only in the Portal session's workspace; naming another (even one the actor belongs to) is the neutral 404, nothing written", async () => {
    const { store, service } = sessions();
    const created = await service.create({ actorUserId: USER_A }, { workspace_id: WS_A, mode: "ASK", idempotency_key: key("p2bws") }, WS_A);
    expect(created.session.workspace_id).toBe(WS_A);
    const implicit = await service.create({ actorUserId: USER_A }, { mode: "ASK", idempotency_key: key("p2bws") }, WS_A);
    expect(implicit.session.workspace_id).toBe(WS_A);
    const before = Object.keys(store.state.sessions).length;
    expect(await refusal(service.create({ actorUserId: USER_A }, { workspace_id: WS_B, mode: "ASK", idempotency_key: key("p2bws") }, WS_A)))
      .toMatchObject({ code: "AI_NATIVE_SESSION_NOT_FOUND", status: 404, message: contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE });
    expect(Object.keys(store.state.sessions)).toHaveLength(before);
    const { boundWorkspaceId } = await import("../src/ai-native/session.service");
    expect(boundWorkspaceId(undefined, WS_A)).toBe(WS_A);
    expect(boundWorkspaceId(WS_A, WS_A)).toBe(WS_A);
    expect(() => boundWorkspaceId(WS_B, WS_A)).toThrow(AiNativeError);
  });

  it("the session list route binds the same way (a named foreign workspace is the neutral 404 before any read)", async () => {
    const { AiNativeSessionController } = await import("../src/ai-native/session.controller");
    let listed = 0;
    const stub = { list: async () => { listed += 1; return { schema_version: "ai_native.session_list.v1", workspace_id: WS_A, items: [], next_cursor: null }; } };
    const controller = new AiNativeSessionController(stub as never, {} as never, {} as never, {} as never, {} as never);
    const request = { portalUser: { userId: USER_A }, portalWorkspaceId: WS_A, headers: {} } as never;
    const reply = { header() { return reply; }, code() { return reply; }, send() { return reply; } } as never;
    expect(await refusal(controller.list(request, reply, { workspace_id: WS_B }))).toMatchObject({ code: "AI_NATIVE_SESSION_NOT_FOUND", status: 404 });
    expect(listed).toBe(0);
    await controller.list(request, reply, { workspace_id: WS_A });
    await controller.list(request, reply, {});
    expect(listed).toBe(2);
  });
});
