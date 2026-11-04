/**
 * S12 P3 · provider-kit smoke (A2 §12.5) and provider OFF / no-egress
 * (QE-T076), in process.
 *
 * The same cell code (`bootP3Cell`), the same routes and the same domain run
 * three times with only configuration changed: TEST_ADAPTER (the scripted
 * adapter), NATIVE with nothing registered (typed absence, every turn
 * PROVIDER_UNAVAILABLE), and NATIVE with a registered native stand-in under
 * `AI_NATIVE_PROVIDER_ADAPTER` plus an egress rule for its profile. The stand-in
 * is labelled: it is the scripted adapter answering with a REAL_PROVIDER
 * profile document, no vendor, no network, no credential — it proves the slot
 * switch and the request/egress path only. Native authentication, model and
 * protocol checks stay NOT_RUN (Bobby, BR-10 / BR-102).
 */

import { afterEach, describe, expect, it } from "vitest";

import type { AgentBridgePort, BridgeRequest, Capabilities } from "../src/ai-native/bridge/contract";
import { ScriptedTestAdapter, TEST_ADAPTER_SCENARIOS } from "../src/ai-native/provider-test-adapter";
import { main as smokeMain, SMOKE_EXIT } from "../src/ai-native/provider/conformance/smoke.cli";
import { bootP3Cell, eventsOf, p3Actor, payloadOf, type P3Cell, type P3CellOptions } from "./ai-native-s12-p3.harness";

const A = p3Actor("s12kit", "ws_s12kit");
const cells: P3Cell[] = [];
async function boot(options: Partial<P3CellOptions> = {}): Promise<P3Cell> {
  const cell = await bootP3Cell({ actors: [A], ...options });
  cells.push(cell);
  return cell;
}
afterEach(async () => {
  while (cells.length > 0) await cells.pop()!.close();
});

const NATIVE_PROFILE = "profile_native_stand_in";

/** The capability document of the stand-in: the scripted adapter's, with its one profile relabelled REAL_PROVIDER (no vendor behind it). */
function nativeDocument(doc: Capabilities): Capabilities {
  const profile = doc.model_profiles.find((row) => row.runtime_label === "TEST_ADAPTER")!;
  return {
    ...doc,
    connections: doc.connections.map((row) => (row.auth_mode === "TEST_ADAPTER" ? { ...row, auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API", connection_owner: "WORKSPACE" } : row)),
    model_profiles: [{ ...profile, model_profile_ref: NATIVE_PROFILE, provider: "native_stand_in", model: "stand_in_model", transport: "in_process_stand_in",
      auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API", connection_owner: "WORKSPACE", runtime_label: "REAL_PROVIDER",
      cache: { ...profile.cache, resolved_for: { ...profile.cache.resolved_for, auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API", model: "stand_in_model", transport: "in_process_stand_in" } },
      usage: { ...profile.usage, usage_schema_ref: "native_stand_in.usage.v1", mapping_version: "usage_mapping_stand_in_v1" } }],
  } as Capabilities;
}

const NATIVE_POLICY = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "REAL_PROVIDER", model_profile_ref: NATIVE_PROFILE },
  classes: { PLATFORM_INSTRUCTIONS: "ALLOWED", CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "ALLOWED", AGGREGATE_METRICS: "ALLOWED" } }] });

async function chat(cell: P3Cell, text = "scenario:general") {
  const session = await cell.openSession(A);
  const sent = await cell.send(A, session, text);
  expect(sent.status, sent.body.slice(0, 300)).toBe(202);
  await cell.drain();
  const receipt = sent.json<{ attempt: { attempt_id: string }; task: { task_id: string } }>();
  return { session, receipt, events: await cell.activity(A, session) };
}

describe("S12 P3 · provider-kit smoke: TEST_ADAPTER → native by configuration only (A2 §12.5)", () => {
  it("TEST_ADAPTER: the scripted adapter answers through the boundary; the binding carries a connection ref and an actor context ref", async () => {
    const cell = await boot();
    const { receipt, events } = await chat(cell);
    expect(payloadOf(events, "turn.started")).toMatchObject({ runtime_label: "TEST_ADAPTER" });
    expect(cell.sessionStore.state.attempts[receipt.attempt.attempt_id]?.status).toBe("COMPLETED");
    const binding = (cell.providerStore as unknown as { state: { bindings: Array<Record<string, unknown>> } }).state.bindings.at(-1)!;
    expect(binding).toMatchObject({ attempt_id: receipt.attempt.attempt_id, model_profile_ref: "profile_test_adapter_a" });
  });

  it("NATIVE with nothing registered: typed absence PROVIDER_ADAPTER_NOT_REGISTERED, Send fails PROVIDER_UNAVAILABLE, nothing else changes", async () => {
    const cell = await boot({ flags: { AI_NATIVE_PROVIDER_ADAPTER_MODE: "NATIVE" } });
    expect(cell.testAdapter).toBeNull();
    const { session, receipt, events } = await chat(cell);
    expect(payloadOf(events, "turn.failed")).toMatchObject({ code: "PROVIDER_UNAVAILABLE", side_effect_state: "NONE_DISPATCHED" });
    expect(cell.sessionStore.state.tasks[receipt.task.task_id]?.state).toBe("FAILED");
    expect(cell.sessionStore.state.attempts[receipt.attempt.attempt_id]?.status).not.toBe("COMPLETED");
    const capabilities = await cell.call(A, "GET", `/provider/capabilities?session_id=${session}`);
    expect(capabilities.status).toBe(200);
    expect(capabilities.json()).toMatchObject({ source: "NONE", absence: "PROVIDER_ADAPTER_NOT_REGISTERED", profiles: [] });
  });

  it("NATIVE with a registered stand-in and an egress rule: the same routes reach it with refs only; the test adapter is not bound", async () => {
    const requests: BridgeRequest[] = [];
    let holder: P3Cell | null = null;
    const standIn = new ScriptedTestAdapter({ pull: () => holder?.materializer ?? null, scenarios: TEST_ADAPTER_SCENARIOS, capabilities: nativeDocument });
    const recording: AgentBridgePort = new Proxy(standIn, { get: (target, property, receiver) => {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (property === "startTurn") return async (request: BridgeRequest) => { requests.push(structuredClone(request)); return target.startTurn(request); };
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    } });
    const cell = await boot({ flags: { AI_NATIVE_PROVIDER_ADAPTER_MODE: "NATIVE", AI_NATIVE_EGRESS_POLICY: NATIVE_POLICY }, native: recording });
    holder = cell;
    expect(cell.testAdapter).toBeNull();
    const { receipt, events } = await chat(cell);
    expect(payloadOf(events, "turn.started")).toMatchObject({ runtime_label: "REAL_PROVIDER", model_profile_ref: NATIVE_PROFILE });
    expect(cell.sessionStore.state.attempts[receipt.attempt.attempt_id]?.status).toBe("COMPLETED");
    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    // request.v1 carries refs only: no message text, no tool output, no secret, no workspace or user id.
    expect(Object.keys(request).sort()).toEqual(expect.arrayContaining(["actor_context_ref", "connection_ref", "model_profile_ref", "request_key", "schema_version"]));
    expect(request.model_profile_ref).toBe(NATIVE_PROFILE);
    expect(JSON.stringify(request)).not.toMatch(/scenario:general|usr_s12kit|ws_s12kit/);
    expect(request.actor_context_ref).toMatch(/^acx_/);
  });
});

describe("S12 P3 · provider OFF / no egress (QE-T076)", () => {
  it("provider OFF: Send fails typed, the adapter slot is not consulted, no binding row is written", async () => {
    const cell = await boot({ flags: { FEATURE_AI_NATIVE_PROVIDER: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false", AI_NATIVE_PROVIDER_ADAPTER_MODE: "NATIVE" } });
    expect(cell.testAdapter).toBeNull();
    const { events } = await chat(cell);
    expect(payloadOf(events, "turn.failed")).toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(eventsOf(events, "turn.started")).toEqual([]);
    expect((cell.providerStore as unknown as { state: { bindings: unknown[] } }).state.bindings).toEqual([]);
  });

  it("TEST_ADAPTER never widens the policy: a connected REAL_PROVIDER profile with no egress rule is EGRESS_NOT_ADMITTED, cannot be chosen, never answers", async () => {
    const cell = await boot({ hooks: { capabilities: (doc) => {
      const real = nativeDocument(structuredClone(doc)).model_profiles[0]!;
      const connection = { connection_ref: "stand_in_connection", state: "CONNECTED", auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API", connection_owner: "WORKSPACE" };
      return { ...doc, connections: [...doc.connections, connection], model_profiles: [...doc.model_profiles, real] } as Capabilities;
    } } });
    const session = await cell.openSession(A);
    const capabilities = (await cell.call(A, "GET", `/provider/capabilities?session_id=${session}`)).json<{ profiles: Array<{ model_profile_ref: string; admitted: boolean; not_admitted_reason: string | null }> }>();
    const byRef = Object.fromEntries(capabilities.profiles.map((profile) => [profile.model_profile_ref, profile]));
    expect(byRef.profile_test_adapter_a).toMatchObject({ admitted: true, not_admitted_reason: null });
    expect(byRef[NATIVE_PROFILE]).toMatchObject({ admitted: false, not_admitted_reason: "EGRESS_NOT_ADMITTED" });
    const preferred = await cell.call(A, "POST", `/sessions/${session}/provider`, { model_profile_ref: NATIVE_PROFILE, idempotency_key: cell.key("pref") });
    expect(preferred.status).toBe(409);
    expect(preferred.json<{ error: { code: string } }>().error.code).toBe("PROVIDER_PROFILE_NOT_ADMITTED");
    const sent = await cell.send(A, session, "scenario:general");
    expect(sent.status).toBe(202);
    await cell.drain();
    const labels = eventsOf(await cell.activity(A, session), "turn.started").map((event) => (event.payload as { runtime_label: string }).runtime_label);
    expect(labels).toEqual(["TEST_ADAPTER"]);
  });

  it("the S11 smoke runner's native lane without a native module runs nothing and never reports green (exit NOTHING_RAN)", async () => {
    const writes: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    const originalErr = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: string) => { writes.push(String(chunk)); return true; }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string) => { writes.push(String(chunk)); return true; }) as typeof process.stderr.write;
    let code: number;
    try {
      code = await smokeMain(["--json"], { AI_NATIVE_SMOKE_ADAPTER: "bridge", AI_NATIVE_SMOKE_BRIDGE_MODULE: "/nonexistent/adapter.module.js", AI_NATIVE_EGRESS_POLICY: "" });
    } finally {
      process.stdout.write = original;
      process.stderr.write = originalErr;
    }
    expect(code).toBe(SMOKE_EXIT.NOTHING_RAN);
    expect(writes.join("")).toContain("NOT_RUN");
  }, 60_000);
});
