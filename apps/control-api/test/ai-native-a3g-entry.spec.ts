/**
 * A3-G (A3 §12.1 B1, B4; findings F57, F58) · the two reads the shell and the
 * Run Library use to enter AI Native, on the in-memory experiments store.
 * PostgreSQL lane of the run-origins join: `ai-native-a3g-entry.db.spec.ts`.
 *
 * Proves: availability reports the module gate's own two checks in its order
 * (FEATURE_AI_NATIVE, then the runtime off switch) and nothing else; run
 * origins name only REAL commands of the reader's workspace that admitted the
 * run, return a session id to its owner only, say NO_AI_NATIVE_COMMAND for a
 * run looked up and not found (never for one not asked), refuse a non-member
 * neutrally, and refuse a malformed, oversized or duplicated run list before
 * the store is touched. Both bodies validate against zod and OpenAPI.
 */

import { describe, expect, it, vi } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { aiNativeAvailability } from "../src/ai-native/loop/availability.controller";
import { AiNativeRunOriginsService } from "../src/ai-native/loop/run-origins.service";
import {
  AI_NATIVE_RUN_ORIGINS_MAX,
  AiNativeAvailabilitySchema,
  AiNativeRunOriginsGetV1RequestSchema,
  AiNativeRunOriginsSchema,
} from "../src/ai-native/session.contract";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const WS = "ws_a3g";
const OWNER = "usr_owner";
const MEMBER = "usr_member";
const OUTSIDER = "usr_outsider";
const id = (prefix: string, n: number) => `${prefix}_${"a".repeat(19)}${"bcdefghijklmnopqrstuvwxyz"[n]}`;

describe("A3-G · availability (B4)", () => {
  it.each([
    [{ FEATURE_AI_NATIVE: "false" }, false, "UNAVAILABLE", "AI_NATIVE_NOT_ENABLED"],
    [{ FEATURE_AI_NATIVE: "false" }, true, "UNAVAILABLE", "AI_NATIVE_NOT_ENABLED"],
    [{ FEATURE_AI_NATIVE: "true" }, true, "UNAVAILABLE", "AI_NATIVE_RUNTIME_OFF"],
    [{ FEATURE_AI_NATIVE: "true" }, false, "AVAILABLE", null],
  ] as const)("flag %j, runtime off %s → %s %s", (config, off, state, reason) => {
    const runtime = { off: vi.fn(() => off) };
    const body = aiNativeAvailability(config, runtime);
    expect(body).toEqual({ schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP", state, reason_code: reason });
    // The flag is checked first, as AiNativeEnabledGuard does: with it off the switch is not consulted.
    expect(runtime.off).toHaveBeenCalledTimes(config.FEATURE_AI_NATIVE === "true" ? 1 : 0);
    expect(AiNativeAvailabilitySchema.safeParse(body).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeAvailability").assert(body);
  });

  it("reads no switch when none is bound", () => {
    expect(aiNativeAvailability({ FEATURE_AI_NATIVE: "true" }, null).state).toBe("AVAILABLE");
  });
});

/** One experiment with one approval and one REAL (or FIXTURE) command whose state log ends ADMITTED with `runId`. */
function seed(store: AiNativeExperimentsMemoryStore, n: number, runId: string, options: { sessionId: string | null; runtime?: "REAL" | "FIXTURE" }) {
  const experimentId = id("xpt", n), approvalId = id("apv", n), commandId = id("cmd", n);
  store.state.experiments.push({ experiment_id: experimentId, workspace_id: WS, owner_user_id: OWNER, session_id: options.sessionId,
    question: "q", hypothesis: null, origin: "USER", created_by_task_id: null, created_by_turn_id: null, created_at_utc_ms: 1 + n });
  store.state.approvals.push({ approval_id: approvalId, workspace_id: WS, experiment_id: experimentId, plan_revision_id: id("pl", n),
    execution_manifest_digest: `sha256:${"0".repeat(64)}`, node_ids: [id("nod", n)], actor_user_id: OWNER, session_id: options.sessionId,
    budget: {} as never, consent: {} as never, policy_version: "ai_native.approval-policy.v1", issued_at_utc_ms: 1, expires_at_utc_ms: 2 });
  store.state.commands.push({ command_id: commandId, workspace_id: WS, approval_id: approvalId, node_id: id("nod", n), client_intent_id: `ainl.${commandId}`,
    requested_spec_digest: "0".repeat(64), runtime: options.runtime ?? "REAL", lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: 1, created_at_utc_ms: 1 });
  const state = { command_id: commandId, workspace_id: WS, reason_code: null, link_verified: false, retry_after_seconds: null, fencing_token: 1,
    attempt_id: null, actor_user_id: OWNER, at_utc_ms: 1 };
  store.state.states.push({ ...state, seq: 1, state: "READY", run_id: null }, { ...state, seq: 2, state: "ADMITTED", run_id: runId, link_verified: true });
  return { experimentId, commandId };
}

function harness() {
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, OWNER);
  store.addMember(WS, MEMBER);
  const session = id("ses", 0);
  store.addSession({ session_id: session, workspace_id: WS, owner_user_id: OWNER });
  const withSession = seed(store, 1, "rrun_ai_native", { sessionId: session });
  const noSession = seed(store, 2, "rrun_no_session", { sessionId: null });
  seed(store, 3, "rrun_fixture", { sessionId: session, runtime: "FIXTURE" });
  return { store, service: new AiNativeRunOriginsService(store), session, withSession, noSession };
}

describe("A3-G · run origins (B1)", () => {
  it("names the owner's session, withholds another member's, and says NO_AI_NATIVE_COMMAND only for runs it looked up", async () => {
    const { service, session, withSession, noSession } = harness();
    const runs = ["rrun_ai_native", "rrun_no_session", "rrun_fixture", "rrun_manual"];
    const owner = await service.read({ actorUserId: OWNER }, WS, runs);
    expect(owner.body.items).toEqual([
      { run_id: "rrun_ai_native", origin: "AI_NATIVE", experiment_id: withSession.experimentId, command_id: withSession.commandId, session_id: session, session_access: "OWNER" },
      { run_id: "rrun_no_session", origin: "AI_NATIVE", experiment_id: noSession.experimentId, command_id: noSession.commandId, session_id: null, session_access: "NO_SESSION" },
      // A FIXTURE command's run id never names a Research run.
      { run_id: "rrun_fixture", origin: "NO_AI_NATIVE_COMMAND", experiment_id: null, command_id: null, session_id: null, session_access: null },
      { run_id: "rrun_manual", origin: "NO_AI_NATIVE_COMMAND", experiment_id: null, command_id: null, session_id: null, session_access: null },
    ]);
    const member = await service.read({ actorUserId: MEMBER }, WS, ["rrun_ai_native"]);
    expect(member.body.items).toEqual([
      { run_id: "rrun_ai_native", origin: "AI_NATIVE", experiment_id: withSession.experimentId, command_id: withSession.commandId, session_id: null, session_access: "NOT_OWNER" },
    ]);
    for (const body of [owner.body, member.body]) {
      expect(AiNativeRunOriginsSchema.safeParse(body).success).toBe(true);
      openApiValidator(DOCUMENT, "AiNativeRunOrigins").assert(body);
    }
    // The ETag is the reader's: the same runs read by another member never share a validator.
    expect((await service.read({ actorUserId: MEMBER }, WS, runs)).etag).not.toBe(owner.etag);
    expect((await service.read({ actorUserId: OWNER }, WS, runs)).etag).toBe(owner.etag);
  });

  it("refuses a non-member with the neutral 404 and reads nothing for them", async () => {
    const { service, store } = harness();
    const spy = vi.spyOn(store, "withActor");
    await expect(service.read({ actorUserId: OUTSIDER }, WS, ["rrun_ai_native"])).rejects.toMatchObject({ status: 404, code: "EXPERIMENT_NOT_READABLE" });
    expect(spy).toHaveBeenCalledOnce();
    // Another workspace of the same member reads none of this one's commands.
    store.addMember("ws_other", OWNER);
    expect((await service.read({ actorUserId: OWNER }, "ws_other", ["rrun_ai_native"])).body.items[0]!.origin).toBe("NO_AI_NATIVE_COMMAND");
  });

  it("is 503 typed, not an empty success, when no experiments store or no origins read is bound", async () => {
    await expect(new AiNativeRunOriginsService(null).read({ actorUserId: OWNER }, WS, ["rrun_x"])).rejects.toBeInstanceOf(AiNativeError);
    const store = new AiNativeExperimentsMemoryStore();
    store.addMember(WS, OWNER);
    const bare = { withActor: (scope: never, mode: never, work: (tx: object) => Promise<unknown>) => store.withActor(scope, mode, (tx) => work({ ...tx, runOrigins: undefined })) };
    await expect(new AiNativeRunOriginsService(bare as never).read({ actorUserId: OWNER }, WS, ["rrun_x"])).rejects.toMatchObject({ status: 503 });
  });

  it.each([
    ["", false],
    ["rrun_a", true],
    ["rrun_a,rrun_b", true],
    ["rrun_a,rrun_a", false],
    ["rrun_a,,rrun_b", false],
    ["rrun_a,../x", false],
    [Array.from({ length: AI_NATIVE_RUN_ORIGINS_MAX }, (_, i) => `rrun_${i}`).join(","), true],
    [Array.from({ length: AI_NATIVE_RUN_ORIGINS_MAX + 1 }, (_, i) => `rrun_${i}`).join(","), false],
  ])("run_ids %s → accepted %s", (runIds, accepted) => {
    expect(AiNativeRunOriginsGetV1RequestSchema.safeParse({ run_ids: runIds }).success).toBe(accepted);
  });

  it("refuses a repeated run_ids parameter and unknown keys", () => {
    expect(AiNativeRunOriginsGetV1RequestSchema.safeParse({ run_ids: ["rrun_a", "rrun_b"] }).success).toBe(false);
    expect(AiNativeRunOriginsGetV1RequestSchema.safeParse({ run_ids: "rrun_a", session_id: "x" }).success).toBe(false);
  });
});
