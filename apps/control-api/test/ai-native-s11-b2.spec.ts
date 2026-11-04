/**
 * S11-B2 · gateway, policy and affordances (BR-114, F14-02, F14-03,
 * F6-06 / BR-41, F7-07 / BR-58), no database.
 *
 * Proves: with context v1 on the snapshot publishes the non-CHAT send actions
 * (`analysis.request`, `authoring.request`, `experiment.request`) as
 * affordances whose reason comes from the same table the send re-checks
 * (flag off, busy task), and a send refuses what the affordance refused; off,
 * nothing is published. An idempotent replay of a classified send resolves
 * before the flag refusal (F14-03). The execution gateway gates every tool
 * call on every attempt, v0 and a retry's reuse included: owner membership,
 * the tool's task kinds, the recorded subset and the deployment flags, each a
 * typed DENIED with nothing dispatched (F14-02). The ANX-01 catalog drops the
 * four analysis tools while FEATURE_AI_NATIVE_ANALYSIS is "false" and agrees
 * with the planner; the materializer still reconstructs that plan (F6-06). An
 * untyped upstream 502 keeps its code on the tool path (F7-07).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import type {
  AgentBridgePort,
  BridgeEvent,
  BridgeRequest,
  CancelReason,
  ContextDeliveryPlanV1,
  InteractionResult,
  ToolResult,
  TurnHandle,
} from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import {
  SEND_KIND_ACTIONS,
  anx01ToolCandidates,
  checkToolCall,
  checkToolFlags,
  sendKindAffordances,
  toolsForConfig,
  toolsForMode,
  toolsForTask,
  type ToolDefinition,
} from "../src/ai-native/gateway/policy";
import { AiNativeToolExecutor, type ToolExecutionContext, type ToolExecutionOutput } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { attemptTools } from "../src/ai-native/provider/materialize/render";
import {
  AiNativeActionAffordanceSchema,
  AiNativeActionIdSchema,
  AiNativeEventSchema,
  AiNativeSessionSnapshotSchema,
  type AiNativeEvent,
} from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AttemptRow } from "../src/ai-native/session.store";

const WS = "ws_s11b2_a";
const USER = { actorUserId: "usr_s11b2_a" };
const ON = {
  FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true",
  FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true",
  FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
};
const ANALYSIS_TOOLS = ["market.resolve_context", "market.read_bars", "market.find_episodes", "analysis.execute"];
type Flags = Record<string, string | number>;

class StepClock extends AiNativeClock {
  t = 1_790_000_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

/** A hand-driven bridge (the gateway spec's pattern): one scripted step per stream call. */
class ScriptedBridge implements AgentBridgePort {
  readonly submittedTools: ToolResult[][] = [];
  readonly starts: string[] = [];
  private step = 0;

  constructor(private readonly steps: Array<(handle: TurnHandle) => BridgeEvent[]>) {}

  async getCapabilities() {
    return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8"));
  }

  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    this.starts.push(req.attempt_id);
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }

  async *streamTurn(handle: TurnHandle): AsyncIterable<BridgeEvent> {
    const events = this.steps[this.step]?.(handle) ?? [];
    this.step += 1;
    for (const event of events) yield event;
  }

  async submitToolResults(_handle: TurnHandle, results: readonly ToolResult[]) {
    this.submittedTools.push([...results]);
    return { accepted: true as const, duplicate: false };
  }

  async submitInteractionResult(_handle: TurnHandle, _result: InteractionResult) {
    return { accepted: true as const, duplicate: false };
  }

  async cancelModelTurn(_handle: TurnHandle, reason: CancelReason) {
    return { requested_by: reason, provider_stop: "CONFIRMED" as const, quantbt_effect: "NONE_MODEL_TURN_ONLY" as const, partial_usage_receipt_id: null };
  }

  async getTurnStatus() {
    return { state: "UNKNOWN" as const, last_sequence: 0, resumable: false, capability_revision: "cap_rev_0001" };
  }

  async resumeTurn(req: BridgeRequest): Promise<TurnHandle> {
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }
}

function ev<T extends BridgeEvent["type"]>(handle: TurnHandle, sequence: number, type: T, payload: Extract<BridgeEvent, { type: T }>["payload"], stepIndex = 0): BridgeEvent {
  return { schema_version: "ai_native.agent_bridge.event.v1", event_id: `evt_s11b2_${sequence}`, turn_id: handle.turnId, attempt_id: handle.attemptId,
    sequence, step_index: stepIndex, type, payload } as BridgeEvent;
}

const started = (handle: TurnHandle, sequence: number, stepIndex = 0, continuation: "NONE" | "TOOL_RESULTS" = "NONE") =>
  ev(handle, sequence, "turn.started", { model_profile_ref: "profile_test_adapter_a", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0",
    provider_request_ref: `preq_${sequence}`, continuation_of: continuation }, stepIndex);

/** Called when a scripted step streams (after the turn started), e.g. to revoke a membership mid-turn. */
interface StepHooks {
  onStep?: (step: number) => void;
}

/** One attempt that calls `name` once and completes after the tool result. */
function toolBridge(name: string, args: Record<string, unknown>, hooks: StepHooks = {}) {
  return new ScriptedBridge([
    (h) => {
      hooks.onStep?.(0);
      return [started(h, 1), ev(h, 2, "tool.call.completed", { tool_call_id: "tc_s11b2_1", name, arguments: args, arguments_complete: true }),
        ev(h, 3, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_s11b2_1"], pending_interaction_id: null,
          final_usage_receipt_id: null, notices: [] })];
    },
    (h) => [started(h, 4, 1, "TOOL_RESULTS"), ev(h, 5, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null,
      final_usage_receipt_id: null, notices: [] }, 1)],
  ]);
}

/** Attempt 1 calls `name`, then fails recoverably; attempt 2 sees the same call again and completes. */
function retryBridge(name: string, args: Record<string, unknown>, hooks: StepHooks = {}) {
  const tool = (h: TurnHandle, sequence: number) => ev(h, sequence, "tool.call.completed", { tool_call_id: "tc_s11b2_1", name, arguments: args, arguments_complete: true });
  const awaiting = (h: TurnHandle, sequence: number) => ev(h, sequence, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_s11b2_1"],
    pending_interaction_id: null, final_usage_receipt_id: null, notices: [] });
  return new ScriptedBridge([
    (h) => [started(h, 1), tool(h, 2), awaiting(h, 3)],
    (h) => [started(h, 4, 1, "TOOL_RESULTS"), ev(h, 5, "turn.failed", { error: { schema_version: "ai_native.agent_bridge.error.v1", code: "PROVIDER_UNAVAILABLE",
      retryable: true, consumer_action: "NEW_ATTEMPT", side_effect_state: "TOOL_RESULTS_COMMITTED", auto_fallback: false, message_safe: "provider unavailable" } }, 1)],
    (h) => {
      hooks.onStep?.(2);
      return [started(h, 1), tool(h, 2), awaiting(h, 3)];
    },
    (h) => [started(h, 4, 1, "TOOL_RESULTS"), ev(h, 5, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null,
      final_usage_receipt_id: null, notices: [] }, 1)],
  ]);
}

/** The fixture `read_evidence` transcript with its one tool call renamed (the readers specs' pattern). */
function transcriptCalling(name: string, args: Record<string, unknown>): unknown[] {
  const items = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "transcript_read_evidence.json"), "utf8")) as Record<string, unknown>[];
  return items.map((item) => item.type === "tool.call.completed" ? { ...item, payload: { ...(item.payload as Record<string, unknown>), name, arguments: args } } : item);
}

interface HarnessOptions {
  flags?: Flags;
  bridge?: AgentBridgePort;
  transcripts?: Record<string, readonly unknown[]>;
  /** Bind the deployment flags into the gateway (the module does; old harnesses do not). */
  gatewayFlags?: boolean;
  tools?: AiNativeToolExecutor;
}

function harness(options: HarnessOptions = {}) {
  /** One mutable config, shared like the module's CONTROL_API_CONFIG. */
  const config: Flags = { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true", ...ON, ...options.flags };
  const store = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, USER.actorUserId);
  profiles.addMember(WS, USER.actorUserId);
  experiments.addMember(WS, USER.actorUserId);
  const planner = new AiNativeContextPlanner(new AiNativeContextMemoryStore(store, profiles, experiments), config as never);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const tools = options.tools ?? new AiNativeToolExecutor(null);
  const bridge = options.bridge ?? new FixtureBridge({ transcripts: options.transcripts ?? {} });
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools, null, options.gatewayFlags ? config as never : null);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, config as never);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, config as never, null, planner);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const session = async (mode: "ASK" | "BUILD" = "ASK") => (await sessions.create(USER, { workspace_id: WS, mode, idempotency_key: key("create") }, WS)).session.session_id;
  const revision = async (sessionId: string) => (await sessions.snapshot(USER, sessionId, null)).body.context.revision;
  const send = async (sessionId: string, text: string, action?: string) => messages.send(USER, sessionId, {
    client_message_id: key("msg"), idempotency_key: key("send"), text, mode: "ASK", context_revision: await revision(sessionId),
    ...(action ? { action_id: action as never } : {}),
  });
  const attempt = (attemptId: string) => store.state.attempts[attemptId] as AttemptRow;
  const activity = async (sessionId: string) => (await sessions.activity(USER, sessionId, { after_seq: 0, limit: 200 })).body.items as AiNativeEvent[];
  return { config, store, clock, tools, gateway, worker, sessions, messages, key, session, revision, send, attempt, activity };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

function completedOf(events: AiNativeEvent[], attemptId?: string) {
  const event = events.find((item) => item.type === "tool.call.completed" && (attemptId === undefined || item.attempt_id === attemptId));
  if (!event || event.type !== "tool.call.completed") throw new Error("no tool.call.completed");
  return event.payload;
}

const digestOf = (tools: readonly ToolDefinition[]) => sha256Digest(canonicalJson([...tools]
  .map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref }))
  .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))));

// ------------------------------------------------------------------ BR-114

describe("S11-B2 · BR-114 send kinds as server affordances", () => {
  it("names each non-CHAT send action with enabled + a typed reason from the send's own table (flag, busy)", () => {
    expect([...SEND_KIND_ACTIONS]).toEqual(["analysis.request", "authoring.request", "experiment.request"]);
    const idle = sendKindAffordances({ contextRevision: 3, taskState: null }, ON);
    expect(idle.map((row) => [row.action_id, row.enabled, row.reason_code])).toEqual([
      ["analysis.request", true, "AI_NATIVE_REASON_NONE"], ["authoring.request", true, "AI_NATIVE_REASON_NONE"], ["experiment.request", true, "AI_NATIVE_REASON_NONE"]]);
    for (const row of idle) {
      expect(AiNativeActionAffordanceSchema.safeParse(row).success, row.action_id).toBe(true);
      expect(row).toMatchObject({ target_ref: null, context_revision: 3, required_inputs: ["text"], effect_class: "CHAT", approval_requirement: "NONE" });
    }
    const drafts = sendKindAffordances({ contextRevision: 3, taskState: "COMPLETED" }, { ...ON, FEATURE_AI_NATIVE_DRAFTS: "false" });
    expect(drafts[1]).toMatchObject({ action_id: "authoring.request", enabled: false, reason_code: "AI_NATIVE_REASON_FLAG_OFF" });
    expect(drafts[1].reason_detail).toMatch(/FEATURE_AI_NATIVE_DRAFTS off/);
    expect(drafts[0].enabled && drafts[2].enabled).toBe(true);
    const v0 = sendKindAffordances({ contextRevision: 3, taskState: null }, { ...ON, FEATURE_AI_NATIVE_CONTEXT_V1: "false" });
    expect(v0.every((row) => !row.enabled && row.reason_code === "AI_NATIVE_REASON_FLAG_OFF" && /FEATURE_AI_NATIVE_CONTEXT_V1/.test(row.reason_detail ?? ""))).toBe(true);
    const busy = sendKindAffordances({ contextRevision: 3, taskState: "RUNNING" }, ON);
    expect(busy.every((row) => !row.enabled && row.reason_code === "AI_NATIVE_REASON_TASK_BUSY")).toBe(true);
    for (const row of [...drafts, ...v0, ...busy]) expect(AiNativeActionAffordanceSchema.safeParse(row).success).toBe(true);
  });

  it("the snapshot publishes them with context v1 on; the send refuses exactly what the affordance refused", async () => {
    const h = harness({ flags: { FEATURE_AI_NATIVE_DRAFTS: "false" } });
    const sessionId = await h.session();
    const snapshot = (await h.sessions.snapshot(USER, sessionId, null)).body;
    expect(AiNativeSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    const kinds = snapshot.available_actions.filter((row) => (SEND_KIND_ACTIONS as readonly string[]).includes(row.action_id));
    expect(kinds.map((row) => [row.action_id, row.enabled, row.reason_code])).toEqual([
      ["analysis.request", true, "AI_NATIVE_REASON_NONE"], ["authoring.request", false, "AI_NATIVE_REASON_FLAG_OFF"], ["experiment.request", true, "AI_NATIVE_REASON_NONE"]]);
    const before = JSON.stringify({ tasks: h.store.state.tasks, attempts: h.store.state.attempts });
    const refused = await rejection(h.send(sessionId, "edit the entry", "authoring.request"));
    expect([refused.code, refused.status]).toEqual(["AI_NATIVE_SEND_ACTION_NOT_ENABLED", 409]);
    expect(JSON.stringify({ tasks: h.store.state.tasks, attempts: h.store.state.attempts })).toBe(before);
    const analysis = await h.send(sessionId, "scan wide candles", "analysis.request");
    expect(analysis.task.kind).toBe("ANALYSIS");
    // While that task runs every send kind reads TASK_BUSY, and the send says the same.
    const busy = (await h.sessions.snapshot(USER, sessionId, null)).body.available_actions;
    expect(busy.find((row) => row.action_id === "experiment.request")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" });
    expect(busy.find((row) => row.action_id === "conversation.send")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" });
    expect((await rejection(h.send(sessionId, "and probe it", "experiment.request"))).code).toBe("AI_NATIVE_TASK_BUSY");
  });

  it("with context v1 off (or no config) nothing is published and the snapshot ETag does not move with the family flags", async () => {
    const ids = async (flags: Flags) => {
      const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false", ...flags } });
      const sessionId = await h.session();
      h.clock.t = 1_795_000_000_000;
      const read = await h.sessions.snapshot(USER, sessionId, null);
      return { ids: read.body.available_actions.map((row) => row.action_id), etag: read.etag.replace(/[0-9a-f]{16,}/g, "<d>") };
    };
    const on = await ids({});
    const off = await ids({ FEATURE_AI_NATIVE_ANALYSIS: "false", FEATURE_AI_NATIVE_DRAFTS: "false", FEATURE_AI_NATIVE_EXPERIMENTS: "false" });
    expect(on.ids).toEqual(["conversation.send", "context.update", "tasks.control", "interactions.reply", "navigation.resolve"]);
    expect(off).toEqual(on);
  });

  it("zod and the OpenAPI ActionId agree and carry the three send kinds before the S6 block", () => {
    const openapi = JSON.parse(readFileSync(resolve(__dirname, "../../../packages/contracts/openapi/ai-native-session.openapi.json"), "utf8")) as {
      components: { schemas: Record<string, { enum?: string[] }> } };
    expect(openapi.components.schemas.ActionId!.enum).toEqual([...AiNativeActionIdSchema.options]);
    const options = AiNativeActionIdSchema.options as readonly string[];
    const at = options.indexOf("analysis.request");
    // Lead merge: S11-B4's three Portal actions follow the send kinds, still before the S6 block.
    expect(options.slice(at - 1, at + 7)).toEqual(["profile_core.approve", "analysis.request", "authoring.request", "experiment.request",
      "branches.create", "evaluation_scope.switch_retrospective", "capsules.import", "experiments.steer"]);
  });
});

// ------------------------------------------------------------------ F14-03

describe("S11-B2 · F14-03 a replay resolves before the flag classifier", () => {
  for (const flag of ["FEATURE_AI_NATIVE_ANALYSIS", "FEATURE_AI_NATIVE_CONTEXT_V1"] as const) {
    it(`a replay of a classified send after ${flag} turned off returns the original receipt; a new send is still refused`, async () => {
      const h = harness();
      const sessionId = await h.session();
      const request = { client_message_id: "msg-f1403-0001", idempotency_key: "send-f1403-0001", text: "scan wide candles", mode: "ASK" as const,
        context_revision: await h.revision(sessionId), action_id: "analysis.request" as const };
      const first = await h.messages.send(USER, sessionId, request);
      expect(first.task.kind).toBe("ANALYSIS");
      h.config[flag] = "false";
      const replay = await h.messages.send(USER, sessionId, request);
      expect(replay).toEqual({ ...first, replayed: true });
      expect(Object.values(h.store.state.tasks)).toHaveLength(1);
      await h.store.withSystem(async (tx) => tx.updateTask(first.task.task_id, { state: "COMPLETED", updated_at: 1 }));
      const fresh = await rejection(h.messages.send(USER, sessionId, { ...request, client_message_id: "msg-f1403-0002", idempotency_key: "send-f1403-0002" }));
      expect([fresh.code, fresh.status]).toEqual(["AI_NATIVE_SEND_ACTION_NOT_ENABLED", 409]);
      expect(Object.values(h.store.state.tasks)).toHaveLength(1);
    });
  }
});

// ------------------------------------------------------------------ F14-02

describe("S11-B2 · F14-02 the gateway gates every attempt path", () => {
  it("checkToolCall enforces task kinds when the gateway names the kind; the two-argument form is the ANX-01 check", () => {
    const submit = { name: "reviews.submit", arguments: { alpha_id: "alpha-demo", observations: [], assessment: null, keep: [], limits: [], next_test: null, decision: null },
      arguments_complete: true };
    expect(checkToolCall(submit, "ASK")).toMatchObject({ ok: true });
    expect(checkToolCall(submit, "ASK", "REVIEW")).toMatchObject({ ok: true });
    for (const kind of ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", null] as const) {
      expect(checkToolCall(submit, "ASK", kind), String(kind)).toMatchObject({ ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_KIND" });
    }
    const progress = { name: "research.read_run_progress", arguments: { run_id: `rrun_${"1".repeat(32)}`, view: "CONSOLE" }, arguments_complete: true };
    expect(checkToolCall(progress, "ASK", "CHAT")).toMatchObject({ ok: true });
    expect(checkToolCall(progress, "ASK", "REVIEW")).toMatchObject({ ok: false, failure_code: "TOOL_NOT_IN_TASK_KIND" });
    const read = checkToolCall({ name: "research.read_session_context", arguments: {}, arguments_complete: true }, "ASK", "REVIEW");
    expect(read).toMatchObject({ ok: true });
    expect(checkToolFlags(read, null)).toBe(read);
    const execute = checkToolCall({ name: "analysis.execute", arguments: { spec: {} }, arguments_complete: true }, "ASK", "CHAT");
    expect(checkToolFlags(execute, {})).toBe(execute); // already refused upstream (schema): nothing to add
    const bars = checkToolCall({ name: "market.read_bars", arguments: { binding_ref: `mkt_${"a".repeat(20)}` }, arguments_complete: true }, "ASK", "CHAT");
    expect(bars).toMatchObject({ ok: true });
    expect(checkToolFlags(bars, { FEATURE_AI_NATIVE_ANALYSIS: "true" })).toBe(bars);
    expect(checkToolFlags(bars, { FEATURE_AI_NATIVE_ANALYSIS: "false" })).toMatchObject({ ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_ENABLED" });
  });

  it("v0 attempt (context v1 off): a REVIEW-only tool called in a CHAT task is refused TOOL_NOT_IN_TASK_KIND and its executor never runs", async () => {
    const args = { alpha_id: "alpha-demo", observations: [], assessment: null, keep: [], limits: [], next_test: null, decision: null };
    const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, transcripts: { read_evidence: transcriptCalling("reviews.submit", args) } });
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "fixture:read_evidence");
    expect(Object.keys(h.attempt(sent.attempt.attempt_id).context_plan as object)).not.toContain("tool_subset");
    await h.worker.drain();
    const events = await h.activity(sessionId);
    for (const event of events) expect(AiNativeEventSchema.safeParse(event).success).toBe(true);
    expect(completedOf(events)).toMatchObject({ name: "reviews.submit", outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_KIND", operation_receipt_ref: null });
    expect(events.some((event) => event.type === "tool.call.requested")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("deployment flags at the gateway: a flagged-off tool is refused TOOL_NOT_ENABLED on a v0 attempt; without bound config the executor stays the guard", async () => {
    const args = { binding_ref: `mkt_${"a".repeat(20)}` };
    const bound = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_ANALYSIS: "false" }, gatewayFlags: true,
      transcripts: { read_evidence: transcriptCalling("market.read_bars", args) } });
    const spy = vi.spyOn(bound.tools, "execute");
    const sessionId = await bound.session();
    await bound.send(sessionId, "fixture:read_evidence");
    await bound.worker.drain();
    expect(completedOf(await bound.activity(sessionId))).toMatchObject({ outcome: "DENIED", failure_code: "TOOL_NOT_ENABLED" });
    expect(spy).not.toHaveBeenCalled();

    const legacy = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_ANALYSIS: "false" },
      transcripts: { read_evidence: transcriptCalling("market.read_bars", args) } });
    const reached = vi.spyOn(legacy.tools, "execute");
    const legacySession = await legacy.session();
    await legacy.send(legacySession, "fixture:read_evidence");
    await legacy.worker.drain();
    expect(reached).toHaveBeenCalledTimes(1);
    expect(completedOf(await legacy.activity(legacySession)).failure_code).not.toBe("TOOL_NOT_ENABLED");
  });

  it("revocation before the turn starts: the model turn is cancelled by policy (MEMBERSHIP_REVOKED) and nothing reaches the bridge", async () => {
    const bridge = toolBridge("research.read_session_context", {});
    const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, bridge });
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "hello");
    h.store.removeMember(WS, USER.actorUserId);
    await h.worker.drain();
    expect(bridge.starts).toEqual([]);
    expect(h.attempt(sent.attempt.attempt_id)).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "MEMBERSHIP_REVOKED" });
  });

  it("revocation mid-turn: a session owner who lost workspace membership gets no new tool run (MEMBERSHIP_REVOKED, nothing dispatched)", async () => {
    const hooks: StepHooks = {};
    const bridge = toolBridge("research.read_session_context", {}, hooks);
    const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, bridge });
    hooks.onStep = () => h.store.removeMember(WS, USER.actorUserId);
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "hello");
    await h.worker.drain();
    const completed = h.store.state.events.find((row) => row.type === "tool.call.completed");
    expect(completed?.payload).toMatchObject({ outcome: "DENIED", failure_code: "MEMBERSHIP_REVOKED" });
    expect(h.store.state.events.some((row) => row.type === "tool.call.requested")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    // Nothing more leaves for the model: the tool results are not submitted, the turn is cancelled by policy.
    expect(bridge.submittedTools).toEqual([]);
    expect(h.attempt(sent.attempt.attempt_id)).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "MEMBERSHIP_REVOKED" });
  });

  it("a retry's reuse passes the same gate: after revocation the earlier receipt is not handed to the model again", async () => {
    const hooks: StepHooks = {};
    const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, bridge: retryBridge("research.read_session_context", {}, hooks) });
    hooks.onStep = (step) => {
      if (step === 2) h.store.removeMember(WS, USER.actorUserId);
    };
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "is the gate late?");
    await h.worker.drain();
    expect(completedOf(await h.activity(sessionId), sent.attempt.attempt_id)).toMatchObject({ outcome: "SUCCEEDED" });
    const retried = await h.messages.retry(USER, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    await h.worker.drain();
    const second = h.store.state.events.find((row) => row.type === "tool.call.completed" && row.attempt_id === retried.attempt.attempt_id);
    expect(second?.payload).toMatchObject({ outcome: "DENIED", failure_code: "MEMBERSHIP_REVOKED" });
    const checkpoint = h.store.state.checkpoints.find((row) => row.kind === "TOOL_RESULT" && row.attempt_id === retried.attempt.attempt_id);
    expect(checkpoint?.payload).toMatchObject({ dispatched: false });
    expect(checkpoint?.payload).not.toHaveProperty("reused_checkpoint_id");
  });

  it("a retry's reuse passes the recompiled subset: a tool whose flag turned off is refused TOOL_NOT_IN_TASK_SUBSET, not reused", async () => {
    const draft = `dft_${"a".repeat(20)}`;
    const h = harness({ bridge: retryBridge("draft.read", { draft_id: draft }) });
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "read the draft");
    await h.worker.drain();
    expect((h.attempt(sent.attempt.attempt_id).context_plan as { tool_subset: { names: string[] } }).tool_subset.names).toContain("draft.read");
    expect(h.store.state.checkpoints.some((row) => row.kind === "TOOL_RESULT" && row.attempt_id === sent.attempt.attempt_id)).toBe(true);
    h.config.FEATURE_AI_NATIVE_DRAFTS = "false";
    const retried = await h.messages.retry(USER, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    expect((h.attempt(retried.attempt.attempt_id).context_plan as { tool_subset: { names: string[] } }).tool_subset.names).not.toContain("draft.read");
    await h.worker.drain();
    const second = h.store.state.events.find((row) => row.type === "tool.call.completed" && row.attempt_id === retried.attempt.attempt_id);
    expect(second?.payload).toMatchObject({ outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_SUBSET" });
    expect(second?.payload.summary).not.toMatch(/Reused/);
  });
});

// ------------------------------------------------------------------ F6-06 / BR-41

describe("S11-B2 · F6-06 / BR-41 the ANX-01 catalog reflects FEATURE_AI_NATIVE_ANALYSIS", () => {
  it("the four analysis tools leave the ANX-01 catalog exactly when the flag is \"false\"; on (or unnamed) it is the pinned list; the planner agrees", () => {
    for (const mode of ["ASK", "BUILD"] as const) {
      expect(toolsForConfig(mode, { FEATURE_AI_NATIVE_ANALYSIS: "true" })).toEqual(toolsForMode(mode));
      expect(toolsForConfig(mode, {})).toEqual(toolsForMode(mode));
      const off = toolsForConfig(mode, { FEATURE_AI_NATIVE_ANALYSIS: "false" });
      expect(off).toEqual(toolsForMode(mode).filter((tool) => !ANALYSIS_TOOLS.includes(tool.name)));
      const planner = toolsForTask("CHAT", mode, { ...ON, FEATURE_AI_NATIVE_ANALYSIS: "false" } as never).map((tool) => tool.name);
      expect(planner.filter((name) => ANALYSIS_TOOLS.includes(name))).toEqual([]);
      expect(off.map((tool) => tool.name).filter((name) => ANALYSIS_TOOLS.includes(name))).toEqual([]);
    }
  });

  it("an ANX-01 send compiles the deployment catalog; the materializer still reconstructs that plan; a call is refused typed", async () => {
    const plan = async (analysis: string | undefined) => {
      const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false", ...(analysis === undefined ? {} : { FEATURE_AI_NATIVE_ANALYSIS: analysis }) } });
      if (analysis === undefined) delete h.config.FEATURE_AI_NATIVE_ANALYSIS;
      const sessionId = await h.session();
      const sent = await h.send(sessionId, "hello");
      const stored = h.attempt(sent.attempt.attempt_id).context_plan as { plan: ContextDeliveryPlanV1 };
      return { stored, block: stored.plan.blocks.find((block) => block.ref === "tool_catalog:anx01")! };
    };
    const off = await plan("false");
    expect(off.block.digest).toBe(digestOf(toolsForConfig("ASK", { FEATURE_AI_NATIVE_ANALYSIS: "false" })));
    expect(off.block.digest).not.toBe(digestOf(toolsForMode("ASK")));
    expect(attemptTools(off.stored, off.block, "ASK", "CHAT").names.filter((name) => ANALYSIS_TOOLS.includes(name))).toEqual([]);
    expect(anx01ToolCandidates("ASK", "CHAT")).toHaveLength(8); // S11-K2 (A: 7.3c): + the four lists of a REAL-reader deployment (no research.read_report)
    for (const analysis of ["true", undefined]) {
      const kept = await plan(analysis);
      expect(kept.block.digest, String(analysis)).toBe(digestOf(toolsForMode("ASK")));
      expect(attemptTools(kept.stored, kept.block, "ASK", "CHAT").names).toEqual(toolsForMode("ASK").map((tool) => tool.name));
    }

    const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_ANALYSIS: "false" }, gatewayFlags: true,
      transcripts: { read_evidence: transcriptCalling("analysis.execute", { spec: JSON.parse(readFileSync(resolve(__dirname,
        "../../../packages/contracts/ai-native/analysis/samples/job.formula.json"), "utf8")).spec }) } });
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session();
    await h.send(sessionId, "fixture:read_evidence");
    await h.worker.drain();
    expect(completedOf(await h.activity(sessionId))).toMatchObject({ name: "analysis.execute", outcome: "DENIED", failure_code: "TOOL_NOT_ENABLED" });
    expect(spy).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ F7-07 / BR-58

class UpstreamFailingTools extends AiNativeToolExecutor {
  constructor(private readonly status: 502 | 503) {
    super(null);
  }

  override async execute(_name: string, _args: Record<string, unknown>, _context: ToolExecutionContext): Promise<ToolExecutionOutput> {
    throw new AiNativeError("VALIDATION_UNAVAILABLE", "The upstream answered a bad gateway; nothing was read.", this.status);
  }
}

describe("S11-B2 · F7-07 / BR-58 an upstream bad gateway keeps its code on the tool path", () => {
  for (const status of [502, 503] as const) {
    it(`an untyped ${status} service error is FAILED with its own code, not TOOL_EXECUTION_FAILED`, async () => {
      const h = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, tools: new UpstreamFailingTools(status),
        transcripts: { read_evidence: transcriptCalling("research.read_session_context", {}) } });
      const sessionId = await h.session();
      await h.send(sessionId, "fixture:read_evidence");
      await h.worker.drain();
      expect(completedOf(await h.activity(sessionId))).toMatchObject({ outcome: "FAILED", failure_code: "VALIDATION_UNAVAILABLE",
        summary: "The upstream answered a bad gateway; nothing was read." });
      expect(new AiNativeError("VALIDATION_UNAVAILABLE", "x", 502).status).toBe(502);
    });
  }
});
