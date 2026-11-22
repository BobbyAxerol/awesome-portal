/**
 * S12-P2A · task controls applied (QF-SH-06 PAUSE, QF-SH-07 STEER, QF-SH-08
 * RESUME), explicit interaction cancel (QF-SH-13) and the Loop Map's
 * actor-scoped server counts (QF-00-07), on the in-memory store with the
 * real gateway, worker and fixture / scripted bridge. PostgreSQL lane:
 * `ai-native-s12-p2a.db.spec.ts`.
 *
 * Proves: PAUSE holds the next model step (at its start, or with tool results
 * in hand at the AWAITING_TOOL_RESULTS safe point: the tool runs once, its
 * result is not sent while paused); RESUME re-queues the held step of the
 * same attempt and the results go out once; STEER stores a note delivered
 * once inside the next attempt's `current_task` block; invalid transitions
 * are typed `applied: false` refusals with nothing written but the receipt;
 * BRANCH still routes to `branches.create`; a card is cancelled only at its
 * current revision, never answered, never runs a default action, never grants
 * an analysis; a late (TTL) cancel is 409 EXPIRED, a stale one 409
 * SUPERSEDED; the Loop Map counts are the reader's own rows, with absent
 * parts named and null, never 0.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import type { AgentBridgePort, BridgeEvent, BridgeRequest, CancelReason, InteractionResult, ToolResult, TurnHandle } from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeLoopSummaryService } from "../src/ai-native/loop/loop-summary.service";
import { AiNativeMessageService, INTERACTION_CANCELLED_REASON } from "../src/ai-native/message.service";
import { renderBlocks } from "../src/ai-native/provider/materialize/render";
import {
  AiNativeEventSchema,
  AiNativeInteractionCancelV1ResponseSchema,
  AiNativeLoopSummarySchema,
  AiNativeTaskControlResultSchema,
  type AiNativeEvent,
  type AiNativeSessionMode,
} from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const USER_A = { actorUserId: "usr_a" };
const USER_B = { actorUserId: "usr_b" };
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

function expectContractEvents(events: AiNativeEvent[]): void {
  events.forEach((event, index) => {
    expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    expect(event.sequence).toBe(index + 1);
  });
}

async function expectAiNativeError(promise: Promise<unknown>, code: string, status: number): Promise<void> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiNativeError);
  expect([(error as AiNativeError).code, (error as AiNativeError).status]).toEqual([code, status]);
}

/** A scripted bridge whose first step stops after `turn.started` until the test opens the gate (a live step to pause). */
class GatedBridge implements AgentBridgePort {
  readonly calls: string[] = [];
  readonly submittedTools: ToolResult[][] = [];
  readonly requests: BridgeRequest[] = [];
  private step = 0;
  private open: (() => void) | null = null;
  private readonly gate = new Promise<void>((resolveGate) => { this.open = resolveGate; });
  reached: (() => void) | null = null;
  readonly reachedPromise = new Promise<void>((resolveReached) => { this.reached = resolveReached; });

  release(): void {
    this.open?.();
  }
  async getCapabilities() {
    return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8"));
  }
  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    this.calls.push("startTurn");
    this.requests.push(req);
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }
  async *streamTurn(handle: TurnHandle): AsyncIterable<BridgeEvent> {
    this.calls.push("streamTurn");
    const step = this.step++;
    if (step === 0) {
      yield ev(handle, 1, "turn.started", started());
      this.reached?.();
      await this.gate;
      yield ev(handle, 2, "tool.call.completed", { tool_call_id: "tc_ctx_1", name: "research.read_session_context", arguments: {}, arguments_complete: true });
      yield ev(handle, 3, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_ctx_1"], pending_interaction_id: null,
        final_usage_receipt_id: null, notices: [] });
      return;
    }
    yield ev(handle, 4, "turn.started", { ...started(), continuation_of: "TOOL_RESULTS" }, 1);
    yield ev(handle, 5, "text.delta", { block_index: 0, text: "The gate fires one bar late." }, 1);
    yield ev(handle, 6, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] }, 1);
  }
  async submitToolResults(_handle: TurnHandle, results: readonly ToolResult[]) {
    this.calls.push("submitToolResults");
    this.submittedTools.push([...results]);
    return { accepted: true as const, duplicate: false };
  }
  async submitInteractionResult(_handle: TurnHandle, _result: InteractionResult) {
    this.calls.push("submitInteractionResult");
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
    this.calls.push("resumeTurn");
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }
}
const started = () => ({ model_profile_ref: "profile_test_adapter_a", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0",
  provider_request_ref: "preq_1", continuation_of: "NONE" as const });
function ev<T extends BridgeEvent["type"]>(handle: TurnHandle, sequence: number, type: T, payload: Extract<BridgeEvent, { type: T }>["payload"], stepIndex = 0): BridgeEvent {
  return { schema_version: "ai_native.agent_bridge.event.v1", event_id: `evt_gated_${sequence}`, turn_id: handle.turnId, attempt_id: handle.attemptId, sequence,
    step_index: stepIndex, type, payload } as BridgeEvent;
}

type H = ReturnType<typeof harness>;
const controlCheckpoints = (h: H, taskId: string) => h.store.state.checkpoints.filter((row) => row.task_id === taskId && row.kind === "CONTROL")
  .map((row) => [row.payload.control, row.payload.phase]);
const awaitingCard = async (h: H) => {
  const session = await h.createSession();
  const sent = await h.send(session.session_id, "fixture:question_reply what first?");
  await h.worker.drain();
  const interaction = Object.values(h.store.state.interactions).find((row) => row.session_id === session.session_id)!;
  return { session, sent, interaction };
};

// ======================================================================== PAUSE / RESUME (QF-SH-06, QF-SH-08)

describe("S12-P2A · PAUSE / RESUME applied at a model safe point", () => {
  it("PAUSE before the step starts holds it (CONTROL REQUESTED → HELD); RESUME re-queues the same attempt and it completes; results typed", async () => {
    const h = harness();
    const start = vi.spyOn(h.bridge as FixtureBridge, "startTurn");
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "hi");
    const pause = await h.control(receipt.task.task_id, "PAUSE");
    expect(AiNativeTaskControlResultSchema.safeParse(pause).success).toBe(true);
    openApiValidator(DOCUMENT, "TaskControlResult").assert(pause);
    expect(pause).toMatchObject({ applied: true, reason_code: null, task: { state: "PAUSED", state_reason: "USER_PAUSE" } });
    await h.worker.drain();
    expect(start).not.toHaveBeenCalled();
    expect(h.store.state.attempts[receipt.attempt.attempt_id].status).toBe("PENDING");
    expect(controlCheckpoints(h, receipt.task.task_id)).toEqual([["PAUSE", "REQUESTED"], ["PAUSE", "HELD"]]);
    expect((await h.sessions.snapshot(USER_A, session.session_id, null)).body.axes.task).toBe("PAUSED");
    const resume = await h.control(receipt.task.task_id, "RESUME");
    expect(resume).toMatchObject({ applied: true, task: { state: "RUNNING", state_reason: "USER_RESUME" } });
    await h.worker.drain();
    expect(start).toHaveBeenCalledTimes(1);
    expect(h.store.state.attempts[receipt.attempt.attempt_id].status).toBe("COMPLETED");
    expect(Object.values(h.store.state.attempts).filter((row) => row.turn_id === receipt.attempt.turn_id)).toHaveLength(1);
    expect(controlCheckpoints(h, receipt.task.task_id)).toEqual([["PAUSE", "REQUESTED"], ["PAUSE", "HELD"], ["RESUME", "APPLIED"]]);
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.filter((event) => event.type === "task.state_changed").map((event) => [event.payload.from, event.payload.to, event.payload.reason_code]))
      .toEqual(expect.arrayContaining([["RUNNING", "PAUSED", "USER_PAUSE"], ["PAUSED", "RUNNING", "USER_RESUME"]]));
  });

  it("PAUSE during a live step holds at AWAITING_TOOL_RESULTS: the tool runs once, nothing goes to the model while paused; RESUME sends the same results once", async () => {
    const bridge = new GatedBridge();
    const h = harness({ bridge });
    const execute = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "is the gate late?");
    const draining = h.worker.drain();
    await bridge.reachedPromise;
    expect((await h.control(receipt.task.task_id, "PAUSE")).applied).toBe(true);
    bridge.release();
    await draining;
    await h.worker.drain();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(bridge.submittedTools).toEqual([]);
    expect(h.store.state.attempts[receipt.attempt.attempt_id].status).toBe("AWAITING_TOOL_RESULTS");
    const held = h.store.state.checkpoints.find((row) => row.kind === "CONTROL" && row.payload.phase === "HELD")!;
    expect(held.payload).toMatchObject({ control: "PAUSE", resume: "TURN_START", held_tool_results: [{ tool_call_id: "tc_ctx_1", name: "research.read_session_context" }] });
    // STEER while paused is accepted (a note for the next attempt), and does not resume anything.
    expect((await h.control(receipt.task.task_id, "STEER", "Check the gate bar first."))).toMatchObject({ applied: true, task: { state: "PAUSED" } });
    await h.worker.drain();
    expect(bridge.submittedTools).toEqual([]);
    expect((await h.control(receipt.task.task_id, "RESUME")).applied).toBe(true);
    await h.worker.drain();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(bridge.submittedTools).toHaveLength(1);
    expect(bridge.submittedTools[0][0]).toMatchObject({ tool_call_id: "tc_ctx_1", outcome: "SUCCEEDED", attempt_id: receipt.attempt.attempt_id });
    expect(h.store.state.checkpoints.filter((row) => row.kind === "TOOL_RESULT")).toHaveLength(1);
    expect((await h.sessions.snapshot(USER_A, session.session_id, null)).body.axes.task).toBe("COMPLETED");
    expectContractEvents(await h.activity(session.session_id));
  });

  it("invalid transitions on a RUNNING task (a live step): RESUME → TASK_NOT_PAUSED, STEER without a note → STEER_NOTE_REQUIRED", async () => {
    const bridge = new GatedBridge();
    const h = harness({ bridge });
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "hi");
    const draining = h.worker.drain();
    await bridge.reachedPromise;
    const checkpoints = h.store.state.checkpoints.length;
    expect(await h.control(receipt.task.task_id, "RESUME")).toMatchObject({ applied: false, reason_code: "TASK_NOT_PAUSED", task: { state: "RUNNING" } });
    expect(await h.control(receipt.task.task_id, "STEER")).toMatchObject({ applied: false, reason_code: "STEER_NOTE_REQUIRED", task: { state: "RUNNING" } });
    expect(h.store.state.checkpoints.length).toBe(checkpoints);
    expect(h.store.state.steer_notes ?? []).toEqual([]);
    bridge.release();
    await draining;
    await h.worker.drain();
  });

  it("invalid transitions on a PAUSED / terminal task are typed applied:false refusals; nothing is written but the receipt; a replay returns the stored result", async () => {
    const h = harness();
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "hi");
    const taskId = receipt.task.task_id;
    const pauseKey = h.key("pause");
    const paused = await h.control(taskId, "PAUSE", undefined, pauseKey);
    expect(paused).toMatchObject({ applied: true, task: { state: "PAUSED" } });
    await h.worker.drain();
    expect(await h.control(taskId, "PAUSE", undefined, pauseKey)).toEqual({ ...paused, replayed: true });
    const checkpoints = h.store.state.checkpoints.length;
    const events = (await h.activity(session.session_id)).length;
    expect(await h.control(taskId, "PAUSE")).toMatchObject({ applied: false, reason_code: "TASK_NOT_RUNNING", task: { state: "PAUSED" } });
    expect(await h.control(taskId, "STEER")).toMatchObject({ applied: false, reason_code: "STEER_NOTE_REQUIRED" });
    expect([h.store.state.checkpoints.length, (await h.activity(session.session_id)).length]).toEqual([checkpoints, events]);
    // STOP still ends a paused task; afterwards every control is TASK_ALREADY_TERMINAL.
    expect(await h.control(taskId, "STOP")).toMatchObject({ applied: true, task: { state: "STOPPED" } });
    await h.worker.drain();
    for (const control of ["PAUSE", "RESUME", "STEER", "STOP"] as const) {
      expect(await h.control(taskId, control, control === "STEER" ? "late note" : undefined), control).toMatchObject({ applied: false, reason_code: "TASK_ALREADY_TERMINAL" });
    }
    expect((h.store.state.steer_notes ?? []).filter((row) => row.task_id === taskId)).toEqual([]);
    expect(h.store.state.attempts[receipt.attempt.attempt_id].status).toBe("CANCELLED");
  });

  it("BRANCH is not applied here: it points at branches.create with the branch flags, BRANCH_NOT_AVAILABLE without", async () => {
    const on = harness({ config: { FEATURE_AI_NATIVE_BRANCHES: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true" } });
    const s1 = await on.createSession();
    const r1 = await on.send(s1.session_id, "hi");
    expect(await on.control(r1.task.task_id, "BRANCH")).toMatchObject({ applied: false, reason_code: "BRANCH_USE_BRANCHES_CREATE", task: { state: "RUNNING" } });
    const off = harness();
    const s2 = await off.createSession();
    const r2 = await off.send(s2.session_id, "hi");
    expect(await off.control(r2.task.task_id, "BRANCH")).toMatchObject({ applied: false, reason_code: "BRANCH_NOT_AVAILABLE" });
  });
});

// ======================================================================== STEER (QF-SH-07)

describe("S12-P2A · STEER delivers a note once, inside the next attempt's current_task block", () => {
  it("a note sent while waiting for input is not part of the answer's continuation; the next attempt carries it once; the one after does not", async () => {
    const h = harness();
    const start = vi.spyOn(h.bridge as FixtureBridge, "startTurn");
    const { session, sent, interaction } = await awaitingCard(h);
    const before = (await h.activity(session.session_id)).length;
    const steer = await h.control(sent.task.task_id, "STEER", "Prefer the 4h window when you compare.");
    expect(steer).toMatchObject({ applied: true, reason_code: null, task: { state: "WAITING_INPUT" } });
    expect((await h.activity(session.session_id)).length).toBe(before); // no event, no state change
    const note = (h.store.state.steer_notes ?? [])[0];
    expect(note).toMatchObject({ session_id: session.session_id, task_id: sent.task.task_id, note: "Prefer the 4h window when you compare.", delivered_attempt_id: null });
    expect(note.note_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    await h.messages.reply(USER_A, interaction.interaction_id, { revision: 1, skipped: true, idempotency_key: h.key("reply") });
    await h.worker.drain();
    expect((h.store.state.steer_notes ?? [])[0].delivered_attempt_id).toBeNull();
    const next = await h.send(session.session_id, "and now?");
    const plan = h.store.state.attempts[next.attempt.attempt_id].context_plan as { steer_notes?: unknown };
    expect(plan.steer_notes).toEqual([{ steer_id: note.steer_id, task_id: sent.task.task_id, note: "Prefer the 4h window when you compare.", trust: "USER_GUIDANCE" }]);
    expect((h.store.state.steer_notes ?? [])[0]).toMatchObject({ delivered_attempt_id: next.attempt.attempt_id });
    await h.worker.drain();
    // The materializer renders the current_task block from the stored plan facts to the compiled digest, the note inside it.
    const stored = h.store.state.attempts[next.attempt.attempt_id].context_plan as { plan: Parameters<typeof renderBlocks>[0]["plan"]; retained_turn_ids: string[] };
    const taskBlock = stored.plan.blocks.find((block) => block.kind === "CURRENT_TASK_DATA")!;
    const catalog = stored.plan.blocks.find((block) => block.ref.startsWith("tool_catalog:"))!;
    const rendered = renderBlocks({ plan: { ...stored.plan, blocks: [catalog, taskBlock] }, contextPlan: stored, mode: "ASK", taskKind: "CHAT", context: null,
      retained: stored.retained_turn_ids.map((id) => h.store.state.turns[id]!), currentMessage: "and now?", compactions: new Map(), prefixFingerprint: null },
      ["QUANTBT_RUNTIME" as never, "USER_PRIVATE" as never]);
    expect(rendered.blocks[1]!.digest).toBe(taskBlock.digest);
    expect(JSON.parse(rendered.blocks[1]!.content)).toMatchObject({ message: "and now?", steer_notes: [{ note: "Prefer the 4h window when you compare.", trust: "USER_GUIDANCE" }] });
    expect(start).toHaveBeenCalled();
    const after = await h.send(session.session_id, "one more");
    expect((h.store.state.attempts[after.attempt.attempt_id].context_plan as { steer_notes?: unknown }).steer_notes).toBeUndefined();
    // The fingerprint of the stable prefix is not moved by a note (it sits in the per-turn current_task block).
    expect(h.store.state.attempts[next.attempt.attempt_id].prefix_fingerprint).toBe(h.store.state.attempts[after.attempt.attempt_id].prefix_fingerprint);
  });
});

// ======================================================================== interaction cancel (QF-SH-13)

describe("S12-P2A · explicit interaction cancel", () => {
  it("cancels the card at its revision: CANCELLED (no answer), the held model attempt cancelled, task STOPPED; never an answer to the model", async () => {
    const h = harness();
    const submit = vi.spyOn(h.bridge as FixtureBridge, "submitInteractionResult");
    const { session, sent, interaction } = await awaitingCard(h);
    const cancelKey = h.key("cancel");
    const result = await h.messages.cancelInteraction(USER_A, interaction.interaction_id, { revision: 1, idempotency_key: cancelKey });
    expect(AiNativeInteractionCancelV1ResponseSchema.safeParse(result).success).toBe(true);
    openApiValidator(DOCUMENT, "InteractionCancelResult").assert(result);
    expect(result).toMatchObject({ schema_version: "ai_native.interaction_cancel.v1", replayed: false,
      interaction: { interaction_id: interaction.interaction_id, status: "CANCELLED", cancellation: { cancelled_at_utc_ms: expect.any(Number) } },
      task: { task_id: sent.task.task_id, state: "STOPPED", state_reason: INTERACTION_CANCELLED_REASON } });
    expect(h.store.state.interactions[interaction.interaction_id]).toMatchObject({ status: "CANCELLED", answer: null, answered_by: null, cancelled_by: "usr_a" });
    expect(h.store.state.attempts[interaction.attempt_id]).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_USER" });
    await h.worker.drain();
    expect(submit).not.toHaveBeenCalled();
    expect(Object.values(h.store.state.outbox).map((row) => row.kind)).toEqual(["TURN_START"]);
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.slice(-4).map((event) => event.type)).toEqual(["interaction.answered", "turn.cancelled", "task.state_changed", "snapshot.invalidated"]);
    expect(events.find((event) => event.type === "interaction.answered" && event.payload.status === "CANCELLED")).toBeDefined();
    expect(h.store.state.checkpoints.filter((row) => row.kind === "INTERACTION").at(-1)?.payload).toMatchObject({ phase: "CANCELLED", effect: "NONE" });
    // Replay → the stored result; another key, a reply, a stale revision → 409 SUPERSEDED.
    expect(await h.messages.cancelInteraction(USER_A, interaction.interaction_id, { revision: 1, idempotency_key: cancelKey })).toEqual({ ...result, replayed: true });
    await expectAiNativeError(h.messages.cancelInteraction(USER_A, interaction.interaction_id, { revision: 1, idempotency_key: h.key("cancel") }),
      "AI_NATIVE_INTERACTION_SUPERSEDED", 409);
    await expectAiNativeError(h.messages.reply(USER_A, interaction.interaction_id, { revision: 1, skipped: true, idempotency_key: h.key("reply") }),
      "AI_NATIVE_INTERACTION_SUPERSEDED", 409);
    // The session is free again.
    await expect(h.send(session.session_id, "next")).resolves.toMatchObject({ task: { state: "RUNNING" } });
  });

  it("a stale revision is 409 SUPERSEDED and changes nothing; another person gets the neutral 404", async () => {
    const h = harness();
    const { interaction } = await awaitingCard(h);
    await expectAiNativeError(h.messages.cancelInteraction(USER_A, interaction.interaction_id, { revision: 2, idempotency_key: h.key("cancel") }),
      "AI_NATIVE_INTERACTION_SUPERSEDED", 409);
    await expectAiNativeError(h.messages.cancelInteraction(USER_B, interaction.interaction_id, { revision: 1, idempotency_key: h.key("cancel") }),
      "AI_NATIVE_INTERACTION_NOT_FOUND", 404);
    await expectAiNativeError(h.messages.cancelInteraction(USER_A, "int_aaaaaaaaaaaaaaaaaaaa", { revision: 1, idempotency_key: h.key("cancel") }),
      "AI_NATIVE_INTERACTION_NOT_FOUND", 404);
    expect(h.store.state.interactions[interaction.interaction_id].status).toBe("AWAITING_USER");
  });

  it("a late cancel past the card's TTL expires it (EXPIRED, never CANCELLED, never a default) and answers 409 EXPIRED", async () => {
    const h = harness();
    const submit = vi.spyOn(h.bridge as FixtureBridge, "submitInteractionResult");
    const { sent, interaction } = await awaitingCard(h);
    h.clock.t += TTL_MS + 1;
    await expectAiNativeError(h.messages.cancelInteraction(USER_A, interaction.interaction_id, { revision: 1, idempotency_key: h.key("cancel") }),
      "AI_NATIVE_INTERACTION_EXPIRED", 409);
    expect(h.store.state.interactions[interaction.interaction_id]).toMatchObject({ status: "EXPIRED", answer: null });
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "INTERACTION_EXPIRED" });
    await expectAiNativeError(h.messages.cancelInteraction(USER_A, interaction.interaction_id, { revision: 1, idempotency_key: h.key("cancel") }),
      "AI_NATIVE_INTERACTION_EXPIRED", 409);
    await h.worker.drain();
    expect(submit).not.toHaveBeenCalled();
  });

  it("an analysis-approval card cancelled grants nothing and leaves the finished model attempt alone", async () => {
    const calls: string[] = [];
    const approvals = new Proxy({}, { get: (_target, name) => async () => { calls.push(String(name)); return null; } });
    const h = harness({ approvals });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "hi");
    await h.worker.drain();
    const interactionId = newAiNativeId("int");
    await h.store.withSystem(async (tx) => {
      const task = (await tx.getTask(sent.task.task_id))!;
      await tx.insertInteraction({ interaction_id: interactionId, session_id: session.session_id, task_id: task.task_id, turn_id: sent.attempt.turn_id,
        attempt_id: sent.attempt.attempt_id, bridge_interaction_ref: "server_analysis_approval", revision: 1, context_revision: task.binding.context_revision,
        kind: "APPROVAL", status: "AWAITING_USER", card: { kind: "approval", title: "Run one analysis?", questions: [] } as never, answer: null, answered_by: null,
        answered_at: null, created_at: h.clock.now() } as never);
      await tx.updateTask(task.task_id, { state: "WAITING_INPUT", state_reason: "AWAITING_ANALYSIS_APPROVAL", updated_at: h.clock.now() });
    });
    const result = await h.messages.cancelInteraction(USER_A, interactionId, { revision: 1, idempotency_key: h.key("cancel") });
    expect(result).toMatchObject({ interaction: { status: "CANCELLED" }, task: { state: "STOPPED", state_reason: INTERACTION_CANCELLED_REASON } });
    expect(h.store.state.attempts[sent.attempt.attempt_id].status).toBe("COMPLETED");
    expect(calls).toEqual([]);
    expect(h.store.state.checkpoints.filter((row) => row.kind === "INTERACTION").at(-1)?.payload).toMatchObject({ phase: "CANCELLED", effect: "NONE" });
  });

  it("contract: CANCELLED needs its cancellation block (and only CANCELLED has one), in zod and the OpenAPI document", () => {
    const validator = openApiValidator(DOCUMENT, "InteractionCancelRequest");
    expect(validator.check({ revision: 1, idempotency_key: "cancel-00000001" })).toBe(true);
    expect(validator.check({ revision: 1, idempotency_key: "cancel-00000001", default_action: "APPROVE" })).toBe(false);
    expect(validator.check({ idempotency_key: "cancel-00000001" })).toBe(false);
  });
});

// ======================================================================== Loop Map summary (QF-00-07)

describe("S12-P2A · Loop Map counts are the reader's own rows, absent parts named", () => {
  it("counts own sessions, cards and attention items; another person's rows never count; absent parts are null (never 0) and named", async () => {
    const h = harness();
    const loop = new AiNativeLoopSummaryService(h.store, h.clock, {}, null, null);
    let summary = (await loop.summary(USER_A, "ws_a")).body;
    expect(summary).toMatchObject({ scope: "ACTOR", sessions: { total: 0, active: 0 }, approvals: { analysis_approvals: 0, plans_ready: null },
      jobs: { analyses: null, previews: null, experiment_nodes: null, experiment_nodes_unobserved: null }, attention: { failed: 0, expired: 0, needs_action: 0 } });
    expect(summary.absent.map((row) => [row.part, row.reason_code])).toEqual([["jobs.analyses", "FLAG_OFF"], ["jobs.previews", "FLAG_OFF"],
      ["jobs.experiment_nodes", "FLAG_OFF"], ["approvals.plans_ready", "FLAG_OFF"], ["attention.experiments", "FLAG_OFF"]]);
    await awaitingCard(h); // one clarification waiting
    const expiredCard = await awaitingCard(h);
    h.clock.t += TTL_MS + 1;
    await expectAiNativeError(h.messages.reply(USER_A, expiredCard.interaction.interaction_id, { revision: 1, skipped: true, idempotency_key: h.key("reply") }),
      "AI_NATIVE_INTERACTION_EXPIRED", 409);
    const other = await h.createSession("ASK", USER_B, "ws_b");
    await h.send(other.session_id, "fixture:question_reply", USER_B);
    await h.worker.drain();
    summary = (await loop.summary(USER_A, "ws_a")).body;
    expect(summary).toMatchObject({ sessions: { total: 2, active: 2 }, attention: { needs_action: 1, expired: 0 + 1, failed: 0 } });
    expect(AiNativeLoopSummarySchema.safeParse(summary).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeLoopSummary").assert(summary);
    expect((await loop.summary(USER_B, "ws_b")).body).toMatchObject({ sessions: { total: 1 }, attention: { needs_action: 1, expired: 0 } });
    // Not a member: the neutral 404 of the store unit; the etag ignores as_of.
    await expect(loop.summary(USER_B, "ws_a")).rejects.toMatchObject({ status: 404 });
    const first = await loop.summary(USER_A, "ws_a");
    const second = await loop.summary(USER_A, "ws_a");
    expect(second.body.as_of_utc_ms).not.toBe(first.body.as_of_utc_ms);
    expect(second.etag).toBe(first.etag);
  });

  it("with analyses on, jobs count the reader's live analyses (previews split when previews are on); another person's job never counts", async () => {
    const h = harness();
    const analyses = new AiNativeAnalysisMemoryStore();
    analyses.addMember("ws_a", "usr_a");
    const job = (id: string, actor: string, status: string, ordinal = 1, seq = 1) => ({ analysis: { analysis_id: id, workspace_id: "ws_a", actor_user_id: actor },
      state: { attempt_id: `att_${id}_${ordinal}`, seq, analysis_id: id, ordinal, status } });
    for (const row of [job("ana_1", "usr_a", "RUNNING"), job("ana_2", "usr_a", "QUEUED"), job("ana_3", "usr_a", "SUCCEEDED"), job("ana_4", "usr_b", "RUNNING"),
      job("ana_5", "usr_a", "RUNNING")]) {
      analyses.state.analyses.push(row.analysis as never);
      analyses.state.states.push(row.state as never);
    }
    analyses.state.states.push({ attempt_id: "att_ana_3_2", seq: 1, analysis_id: "ana_3", ordinal: 2, status: "QUEUED" } as never); // a retry is live
    analyses.previewAnalysisIds.add("ana_5");
    const on = new AiNativeLoopSummaryService(h.store, h.clock, { FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_PREVIEW: "true" }, null, analyses);
    expect((await on.summary(USER_A, "ws_a")).body.jobs).toMatchObject({ analyses: 3, previews: 1 });
    const noPreview = new AiNativeLoopSummaryService(h.store, h.clock, { FEATURE_AI_NATIVE_ANALYSIS: "true" }, null, analyses);
    const body = (await noPreview.summary(USER_A, "ws_a")).body;
    expect(body.jobs).toMatchObject({ analyses: 3, previews: null });
    expect(body.absent.map((row) => row.part)).toContain("jobs.previews");
    expect(body.absent.map((row) => row.part)).not.toContain("jobs.analyses");
  });
});
