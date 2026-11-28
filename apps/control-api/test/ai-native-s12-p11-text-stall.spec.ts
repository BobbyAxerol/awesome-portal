/**
 * S12-P11 · finding D2 (QE-T050): the gateway batches `text.delta` (400
 * characters or 150 ms), but the time limit was only checked when the next
 * delta arrived. A stream that stalls after some text left that text unshown
 * and unpersisted, and Stop lost it. Proves: buffered text is persisted
 * within the flush window while the stream is stalled, the rest follows in
 * order, and Stop keeps what was streamed before `turn.cancelled`. In-memory
 * store, real gateway and worker, a scripted stalling bridge.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { AgentBridgePort, BridgeEvent, BridgeRequest, CancelReason, InteractionResult, ToolResult, TurnHandle } from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeEventSchema, type AiNativeEvent, type AiNativeSessionMode } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";

const USER_A = { actorUserId: "usr_a" };
const TTL_MS = 600_000;

/** A step clock (5 ms per read, like the gateway spec) with a jump for TTL cases. */
class StepClock extends AiNativeClock {
  t = 1_790_000_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

function harness(options: { bridge?: AgentBridgePort; config?: Record<string, unknown>; approvals?: unknown } = {}) {
  const store = new AiNativeMemoryStore();
  store.addMember("ws_a", "usr_a");
  store.addMember("ws_b", "usr_b");
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const bridge = options.bridge ?? new FixtureBridge();
  const tools = new AiNativeToolExecutor(null);
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, {
    FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true", AI_NATIVE_INTERACTION_TTL_MS: TTL_MS, ...options.config,
  } as never, (options.approvals ?? null) as never);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const createSession = async (mode: AiNativeSessionMode = "ASK", actor = USER_A, workspace = "ws_a") =>
    (await sessions.create(actor, { workspace_id: workspace, mode, idempotency_key: key("create") }, workspace)).session;
  const send = async (sessionId: string, text: string, actor = USER_A) => {
    const snap = await sessions.snapshot(actor, sessionId, null);
    return messages.send(actor, sessionId, { client_message_id: key("msg"), idempotency_key: key("send"), text, mode: "ASK", context_revision: snap.body.context.revision });
  };
  const activity = async (sessionId: string) => (await sessions.activity(USER_A, sessionId, { after_seq: 0, limit: 200 })).body.items;
  const control = (taskId: string, control: "PAUSE" | "RESUME" | "STEER" | "STOP" | "BRANCH", note?: string, idempotencyKey = key(control.toLowerCase())) =>
    messages.control(USER_A, taskId, { control, idempotency_key: idempotencyKey, ...(note === undefined ? {} : { note }) } as never);
  return { store, clock, fanout, bridge, tools, gateway, worker, sessions, messages, key, createSession, send, activity, control };
}


/** A scripted bridge that streams some text, then stalls until released (or aborted by Stop), then completes. */
class StallBridge implements AgentBridgePort {
  readonly calls: string[] = [];
  private open: (() => void) | null = null;
  private readonly gate = new Promise<void>((resolveGate) => { this.open = resolveGate; });
  stalled: (() => void) | null = null;
  readonly stalledPromise = new Promise<void>((resolveStalled) => { this.stalled = resolveStalled; });

  release(): void {
    this.open?.();
  }
  async getCapabilities() {
    return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8"));
  }
  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }
  async *streamTurn(handle: TurnHandle, options?: { signal?: AbortSignal }): AsyncIterable<BridgeEvent> {
    yield ev(handle, 1, "turn.started", started());
    yield ev(handle, 2, "text.delta", { block_index: 0, text: "The gate fires " });
    yield ev(handle, 3, "text.delta", { block_index: 0, text: "one bar late" });
    this.stalled?.();
    await Promise.race([this.gate, new Promise<void>((resolveAbort) => options?.signal?.addEventListener("abort", () => resolveAbort(), { once: true }))]);
    if (options?.signal?.aborted) return;
    yield ev(handle, 4, "text.delta", { block_index: 0, text: " on entry." });
    yield ev(handle, 5, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] });
  }
  async submitToolResults() {
    return { accepted: true as const, duplicate: false };
  }
  async submitInteractionResult(_handle: TurnHandle, _result: InteractionResult) {
    return { accepted: true as const, duplicate: false };
  }
  async cancelModelTurn(_handle: TurnHandle, reason: CancelReason) {
    this.calls.push(`cancelModelTurn:${reason}`);
    return { requested_by: reason, provider_stop: "CONFIRMED" as const, quantbt_effect: "NONE_MODEL_TURN_ONLY" as const, partial_usage_receipt_id: null };
  }
  async getTurnStatus() {
    return { state: "UNKNOWN" as const, last_sequence: 0, resumable: false, capability_revision: "cap_rev_0001" };
  }
  async resumeTurn(req: BridgeRequest): Promise<TurnHandle> {
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }
}
const started = () => ({ model_profile_ref: "profile_test_adapter_a", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0",
  provider_request_ref: "preq_1", continuation_of: "NONE" as const });
function ev<T extends BridgeEvent["type"]>(handle: TurnHandle, sequence: number, type: T, payload: Extract<BridgeEvent, { type: T }>["payload"], stepIndex = 0): BridgeEvent {
  return { schema_version: "ai_native.agent_bridge.event.v1", event_id: `evt_stall_${sequence}`, turn_id: handle.turnId, attempt_id: handle.attemptId, sequence,
    step_index: stepIndex, type, payload } as BridgeEvent;
}
const texts = (events: AiNativeEvent[]) => events.filter((event) => event.type === "text.delta").map((event) => (event.payload as { text: string }).text).join("");
const agentText = (h: ReturnType<typeof harness>, sessionId: string) =>
  Object.values(h.store.state.turns).find((turn) => turn.session_id === sessionId && turn.role === "AGENT")?.text ?? null;
const settle = (ms: number) => new Promise<void>((resolveWait) => setTimeout(resolveWait, ms));

describe("S12-P11 · text batched before a stall is flushed and kept (finding D2)", () => {
  it("text buffered before the stream stalls is persisted within the flush window, without waiting for the next delta; the rest follows in order", async () => {
    const bridge = new StallBridge();
    const h = harness({ bridge });
    const session = await h.createSession();
    await h.send(session.session_id, "is the gate late?");
    const draining = h.worker.drain();
    await bridge.stalledPromise;
    await settle(400);
    expect(texts(await h.activity(session.session_id))).toBe("The gate fires one bar late");
    expect(agentText(h, session.session_id)).toBe("The gate fires one bar late");
    bridge.release();
    await draining;
    const events = await h.activity(session.session_id);
    expect(texts(events)).toBe("The gate fires one bar late on entry.");
    events.forEach((event, index) => {
      expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
      expect(event.sequence).toBe(index + 1);
    });
    expect(events.at(-3)?.type).toBe("turn.completed");
  });

  it("Stop during the stall keeps the text already streamed: text.delta before turn.cancelled, and the agent turn's text", async () => {
    const bridge = new StallBridge();
    const h = harness({ bridge });
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "is the gate late?");
    const draining = h.worker.drain();
    await bridge.stalledPromise;
    await h.gateway.stop(receipt.attempt.attempt_id);
    await draining;
    const events = await h.activity(session.session_id);
    const kinds = events.map((event) => event.type);
    expect(kinds).toContain("turn.cancelled");
    expect(texts(events)).toBe("The gate fires one bar late");
    expect(kinds.lastIndexOf("text.delta")).toBeLessThan(kinds.indexOf("turn.cancelled"));
    expect(agentText(h, session.session_id)).toBe("The gate fires one bar late");
  });
});
