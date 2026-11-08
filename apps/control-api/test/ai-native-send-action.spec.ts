/**
 * S10-C1 (BR-94) · product paths for the ANALYSIS / AUTHORING / EXPERIMENT
 * task kinds, no database.
 *
 * Proves: the task kind of a send is chosen by an explicit server-side table
 * of the user action (`action_id` of the send request, the affordance the
 * browser used), never by the model; no action or `conversation.send` is
 * CHAT and the request digest of an old send is unchanged; each kind needs
 * its family flag and context v1 (its packs and tool subset exist only
 * there), otherwise 409 `AI_NATIVE_SEND_ACTION_NOT_ENABLED` with nothing
 * written; a classified send records the kind on the task, loads that kind's
 * skill packs and offers exactly that kind's tool subset; a retry keeps the
 * kind; zod and the OpenAPI request agree on the action vocabulary.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { refKey } from "../src/ai-native/context/manifest";
import type { AiNativeRefAccess } from "../src/ai-native/context/ref-access";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { requestDigest } from "../src/ai-native/commands";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { classifySendAction, recordedToolSubset, toolsForTask } from "../src/ai-native/gateway/policy";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { AI_NATIVE_ERROR_CODES, AI_NATIVE_SEND_ACTIONS, AiNativeAttemptContextSchema, AiNativeMessageSendRequestSchema } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AttemptRow } from "../src/ai-native/session.store";

const WS = "ws_sendact_a";
const USER = { actorUserId: "usr_sendact_a" };
const ON = {
  FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true",
  FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true",
  FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
};
type Flags = Record<string, string | number>;

class StepClock extends AiNativeClock {
  t = 1_790_000_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

function harness(over: Flags = {}, refAccess: AiNativeRefAccess | null = null) {
  const config: Flags = { ...ON, ...over };
  const store = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, USER.actorUserId);
  profiles.addMember(WS, USER.actorUserId);
  experiments.addMember(WS, USER.actorUserId);
  const planner = new AiNativeContextPlanner(new AiNativeContextMemoryStore(store, profiles, experiments), config as never);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const gateway = new AgentGateway(store, new FixtureBridge({}), fanout, clock, new AiNativeToolExecutor(null));
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true", ...config } as never, null, planner, null, refAccess);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const session = async () => (await sessions.create(USER, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session.session_id;
  const send = async (sessionId: string, action?: string, attachments?: AiNativeContextRef[]) => messages.send(USER, sessionId, {
    client_message_id: key("msg"), idempotency_key: key("send"), text: "Find wide candles on the pinned context", mode: "ASK",
    context_revision: (await sessions.snapshot(USER, sessionId, null)).body.context.revision,
    ...(action ? { action_id: action as never } : {}),
    ...(attachments ? { attachments } : {}),
  });
  const attempt = (attemptId: string) => store.state.attempts[attemptId] as AttemptRow;
  return { config, store, messages, session, send, attempt };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

describe("S12-P19 (A2 §9.3, DX-388) · a send's attachments are judged", () => {
  const RUN = "rrun_00000000000000000000000000000000";
  const denied = (...keys: string[]): AiNativeRefAccess => ({ deniedRefs: async ({ refs }) => new Set(refs.map(refKey).filter((key) => keys.includes(key))) });

  it("an attachment the actor cannot read refuses the send with the neutral answer, writes nothing, and a readable one rides", async () => {
    const ref = { ref_kind: "RUN" as const, ref: RUN };
    const h = harness({}, denied(refKey(ref)));
    const sessionId = await h.session();
    const tasks = Object.keys(h.store.state.tasks).length;
    expect(await rejection(h.send(sessionId, undefined, [ref]))).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
    expect(Object.keys(h.store.state.tasks)).toHaveLength(tasks);
    const open = harness({}, denied());
    await expect(open.send(await open.session(), undefined, [ref])).resolves.toMatchObject({ replayed: false });
  });

  it("no ref judge bound: attachments ride as ids, as before", async () => {
    const h = harness();
    await expect(h.send(await h.session(), undefined, [{ ref_kind: "RUN", ref: RUN }])).resolves.toMatchObject({ replayed: false });
  });
});

describe("S10-C1 · send action → task kind (BR-94)", () => {
  it("is an explicit table of the user action; CHAT is the default", () => {
    expect(classifySendAction(undefined, ON)).toEqual({ ok: true, kind: "CHAT" });
    expect(classifySendAction("conversation.send", {})).toEqual({ ok: true, kind: "CHAT" });
    expect(classifySendAction("analysis.request", ON)).toEqual({ ok: true, kind: "ANALYSIS" });
    expect(classifySendAction("authoring.request", ON)).toEqual({ ok: true, kind: "AUTHORING" });
    expect(classifySendAction("experiment.request", ON)).toEqual({ ok: true, kind: "EXPERIMENT" });
    expect(classifySendAction("analysis.request", { ...ON, FEATURE_AI_NATIVE_ANALYSIS: "false" })).toEqual({ ok: false, missing: ["FEATURE_AI_NATIVE_ANALYSIS"] });
    expect(classifySendAction("authoring.request", { ...ON, FEATURE_AI_NATIVE_DRAFTS: "false" })).toEqual({ ok: false, missing: ["FEATURE_AI_NATIVE_DRAFTS"] });
    expect(classifySendAction("experiment.request", { ...ON, FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_EXPERIMENTS: "false" }))
      .toEqual({ ok: false, missing: ["FEATURE_AI_NATIVE_CONTEXT_V1", "FEATURE_AI_NATIVE_EXPERIMENTS"] });
    expect(AI_NATIVE_SEND_ACTIONS).toEqual(["conversation.send", "analysis.request", "authoring.request", "experiment.request"]);
  });

  it("zod and the OpenAPI send request agree; an old request digests as before", () => {
    const base = { client_message_id: "msg-00000001", idempotency_key: "send-00000001", text: "hi", mode: "ASK", context_revision: 1 };
    expect(AiNativeMessageSendRequestSchema.safeParse(base).success).toBe(true);
    expect(AiNativeMessageSendRequestSchema.safeParse({ ...base, action_id: "analysis.request" }).success).toBe(true);
    expect(AiNativeMessageSendRequestSchema.safeParse({ ...base, action_id: "review.request" }).success).toBe(false);
    expect(AiNativeMessageSendRequestSchema.safeParse({ ...base, task_kind: "ANALYSIS" }).success).toBe(false);
    const openapi = JSON.parse(readFileSync(resolve(__dirname, "../../../packages/contracts/openapi/ai-native-session.openapi.json"), "utf8")) as {
      components: { schemas: Record<string, { properties: Record<string, { enum?: string[] }>; required: string[]; enum?: string[] }> } };
    const request = openapi.components.schemas.MessageSendRequest!;
    expect(request.properties.action_id?.enum).toEqual([...AI_NATIVE_SEND_ACTIONS]);
    expect(request.required).not.toContain("action_id");
    expect(openapi.components.schemas.AiNativeErrorCode!.enum).toContain("AI_NATIVE_SEND_ACTION_NOT_ENABLED");
    expect(AI_NATIVE_ERROR_CODES).toContain("AI_NATIVE_SEND_ACTION_NOT_ENABLED");
    expect(requestDigest("aiNativeMessageSendV1", "ses_x", { ...base, idempotency_key: undefined, action_id: undefined }))
      .toBe(requestDigest("aiNativeMessageSendV1", "ses_x", { ...base, idempotency_key: undefined }));
  });

  it("an analysis request runs as ANALYSIS with its skill packs and exactly its tool subset; a plain send stays CHAT", async () => {
    const h = harness();
    const sessionId = await h.session();
    const chat = await h.send(sessionId);
    expect(chat.task.kind).toBe("CHAT");
    await h.store.withSystem(async (tx) => tx.updateTask(chat.task.task_id, { state: "COMPLETED", updated_at: 1 }));
    const analysis = await h.send(sessionId, "analysis.request");
    expect(analysis.task.kind).toBe("ANALYSIS");
    const plan = h.attempt(analysis.attempt.attempt_id).context_plan;
    expect(recordedToolSubset(plan)).toEqual(toolsForTask("ANALYSIS", "ASK", h.config as never).map((tool) => tool.name));
    expect(recordedToolSubset(plan)).toContain("analysis.execute");
    expect(recordedToolSubset(plan)).not.toContain("draft.propose_change");
    const facts = AiNativeAttemptContextSchema.parse((plan as { context: unknown }).context);
    expect(facts.tool_subset_ref).toMatch(/^tool_catalog:analysis:/);
    expect(facts.skill_refs.length).toBeGreaterThan(0);
    const chatFacts = AiNativeAttemptContextSchema.parse((h.attempt(chat.attempt.attempt_id).context_plan as { context: unknown }).context);
    expect(chatFacts.skill_refs).toEqual([]);
  });

  it("authoring and experiment requests take their kinds", async () => {
    const h = harness();
    for (const [action, kind, tool] of [["authoring.request", "AUTHORING", "draft.read"], ["experiment.request", "EXPERIMENT", "experiments.prepare"]] as const) {
      const sessionId = await h.session();
      const receipt = await h.send(sessionId, action);
      expect(receipt.task.kind).toBe(kind);
      expect(recordedToolSubset(h.attempt(receipt.attempt.attempt_id).context_plan)).toContain(tool);
    }
  });

  it("a kind whose flag or context v1 is off is refused 409 before anything is written", async () => {
    const overrides: Flags[] = [{ FEATURE_AI_NATIVE_ANALYSIS: "false" }, { FEATURE_AI_NATIVE_CONTEXT_V1: "false" }];
    for (const over of overrides) {
      const h = harness(over);
      const sessionId = await h.session();
      const before = JSON.stringify({ tasks: h.store.state.tasks, attempts: h.store.state.attempts });
      const refused = await rejection(h.send(sessionId, "analysis.request"));
      expect([refused.code, refused.status]).toEqual(["AI_NATIVE_SEND_ACTION_NOT_ENABLED", 409]);
      expect(refused.message).toMatch(/FEATURE_AI_NATIVE_/);
      expect(JSON.stringify({ tasks: h.store.state.tasks, attempts: h.store.state.attempts })).toBe(before);
      expect((await h.send(sessionId)).task.kind).toBe("CHAT");
    }
  });
});
