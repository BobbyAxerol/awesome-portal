/**
 * AI Native ANX-01 gateway / policy / services without a database.
 *
 * The bridge contract transcripts (`packages/contracts/ai-native/bridge/
 * fixtures`) drive the real services and gateway end to end over the
 * in-memory store; every persisted event, snapshot and receipt is parsed with
 * the public zod contract. Acceptance ids: HF-V1-04, HF-V1-06, HF-V1-07,
 * HF-V1-08, HF-V1-14 (in-memory half), HF-V11-14, HF-V11-23; F1 amendments
 * DX-28 (default workspace), DX-29 (`turn.accepted`), DX-30 (retry, HF-V1-11
 * analogue), DX-31 (closed reasons), DX-32 (clock / range pins), DX-35 (user +
 * agent turn), DX-37 (`AI_NATIVE_TASK_BUSY`); NA-05 slice DX-62…DX-64
 * (`research.read_evidence`: pin check, FIXTURE card end to end, reload).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { AiNativeEnabledGuard } from "../src/ai-native/ai-native-enabled.guard";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type {
  AgentBridgePort,
  BridgeEvent,
  BridgeRequest,
  CancelReason,
  InteractionResult,
  ToolResult,
  TurnHandle,
  UsageReceiptV1,
} from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR, FixtureBridge, fixtureDirective } from "../src/ai-native/bridge/fixture-bridge";
import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { AiNativeClock } from "../src/ai-native/clock";
import { compileContext, type ContextCompileInput } from "../src/ai-native/context/compiler";
import { buildManifest, CORE_POLICY_PACK, CORE_POLICY_PACK_DIGEST, DENIED_SUMMARY, STALE_SUMMARY } from "../src/ai-native/context/manifest";
import { FixtureEvidenceReader, type AiNativeEvidenceReader } from "../src/ai-native/context/evidence-reader";
import { DenyListRefAccess, type AiNativeRefAccess } from "../src/ai-native/context/ref-access";
import { AI_NATIVE_MAXIMUM_VIEWERS_PER_SESSION, AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway, isRecoverableFailure } from "../src/ai-native/gateway/agent-gateway";
import { availableActions, checkToolCall, modelMayInvoke, toolsForMode } from "../src/ai-native/gateway/policy";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import {
  AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE,
  AI_NATIVE_ACTION_REASON_CODES,
  AiNativeEventSchema,
  AiNativeIdPattern,
  AiNativeInteractionReplyResultSchema,
  AiNativeSessionListPageSchema,
  AiNativeSessionSnapshotSchema,
  AiNativeTaskControlResultSchema,
  AiNativeTurnReceiptSchema,
  AiNativeUsageSummarySchema,
  type AiNativeEvent,
  type AiNativeSessionMode,
} from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { aggregateUsage, normalizeReceipt } from "../src/ai-native/usage/usage-consumer";

// ---------------------------------------------------------------- harness

class FakeClock extends AiNativeClock {
  private t = 1_790_000_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

const USER_A = { actorUserId: "usr_a" };
const USER_B = { actorUserId: "usr_b" };

function loadTranscript(name: string): Record<string, unknown>[] {
  return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, `transcript_${name}.json`), "utf8"));
}

function harness(options: { bridge?: AgentBridgePort; transcripts?: Record<string, readonly unknown[]>; fixtureFlag?: boolean; access?: AiNativeRefAccess; evidence?: AiNativeEvidenceReader } = {}) {
  const store = new AiNativeMemoryStore();
  store.addMember("ws_a", "usr_a");
  store.addMember("ws_b", "usr_b");
  const clock = new FakeClock();
  const fanout = new AiNativeEventsFanout();
  const bridge = options.bridge ?? new FixtureBridge({ transcripts: options.transcripts });
  const tools = new AiNativeToolExecutor(options.evidence ?? null);
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock, options.access, options.evidence ?? null);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, {
    FEATURE_AI_NATIVE_FIXTURE_BRIDGE: options.fixtureFlag === false ? "false" : "true",
  });
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const createSession = async (mode: AiNativeSessionMode = "ASK", actor = USER_A, workspace = "ws_a") =>
    (await sessions.create(actor, { workspace_id: workspace, mode, idempotency_key: key("create") }, workspace)).session;
  const send = async (sessionId: string, text: string, extra: { mode?: AiNativeSessionMode; actor?: typeof USER_A; context_revision?: number } = {}) => {
    const snap = await sessions.snapshot(extra.actor ?? USER_A, sessionId, null);
    return messages.send(extra.actor ?? USER_A, sessionId, {
      client_message_id: key("msg"),
      idempotency_key: key("send"),
      text,
      mode: extra.mode ?? "ASK",
      context_revision: extra.context_revision ?? snap.body.context.revision,
    });
  };
  const activity = async (sessionId: string) => {
    const page = await sessions.activity(USER_A, sessionId, { after_seq: 0, limit: 200 });
    return page.body.items;
  };
  return { store, clock, fanout, bridge, tools, gateway, worker, sessions, messages, key, createSession, send, activity };
}

function types(events: AiNativeEvent[]): string[] {
  return events.map((event) => event.type);
}

function expectContractEvents(events: AiNativeEvent[]): void {
  events.forEach((event, index) => {
    expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    expect(event.sequence).toBe(index + 1);
  });
}

async function expectAiNativeError(promise: Promise<unknown>, code: string, status: number): Promise<AiNativeError> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiNativeError);
  expect((error as AiNativeError).code).toBe(code);
  expect((error as AiNativeError).status).toBe(status);
  return error as AiNativeError;
}

/** A hand-driven bridge: scripted steps, an optional hang until Stop, and call records. */
class ScriptedBridge implements AgentBridgePort {
  readonly calls: string[] = [];
  readonly cancels: CancelReason[] = [];
  readonly submittedTools: ToolResult[][] = [];
  readonly submittedInteractions: InteractionResult[] = [];
  private step = 0;
  started: (() => void) | null = null;
  readonly startedPromise = new Promise<void>((resolveStarted) => { this.started = resolveStarted; });

  constructor(private readonly steps: Array<(handle: TurnHandle) => BridgeEvent[]>, private readonly hangAfterLastStep = false) {}

  async getCapabilities() {
    return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8"));
  }

  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    this.calls.push("startTurn");
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }

  async *streamTurn(handle: TurnHandle, options: { signal?: AbortSignal } = {}): AsyncIterable<BridgeEvent> {
    this.calls.push("streamTurn");
    const events = this.steps[this.step]?.(handle) ?? [];
    this.step += 1;
    for (const event of events) yield event;
    this.started?.();
    if (this.hangAfterLastStep && this.step >= this.steps.length) {
      await new Promise<void>((resolveAbort) => options.signal?.addEventListener("abort", () => resolveAbort(), { once: true }));
    }
  }

  async submitToolResults(_handle: TurnHandle, results: readonly ToolResult[]) {
    this.calls.push("submitToolResults");
    this.submittedTools.push([...results]);
    return { accepted: true as const, duplicate: false };
  }

  async submitInteractionResult(_handle: TurnHandle, result: InteractionResult) {
    this.calls.push("submitInteractionResult");
    this.submittedInteractions.push(result);
    return { accepted: true as const, duplicate: false };
  }

  async cancelModelTurn(_handle: TurnHandle, reason: CancelReason) {
    this.calls.push("cancelModelTurn");
    this.cancels.push(reason);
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

function ev<T extends BridgeEvent["type"]>(handle: TurnHandle, sequence: number, type: T, payload: Extract<BridgeEvent, { type: T }>["payload"], stepIndex = 0): BridgeEvent {
  return {
    schema_version: "ai_native.agent_bridge.event.v1",
    event_id: `evt_scripted_${sequence}`,
    turn_id: handle.turnId,
    attempt_id: handle.attemptId,
    sequence,
    step_index: stepIndex,
    type,
    payload,
  } as BridgeEvent;
}

const started = (handle: TurnHandle, sequence: number, stepIndex = 0, continuation: "NONE" | "TOOL_RESULTS" | "INTERACTION_RESULT" = "NONE") =>
  ev(handle, sequence, "turn.started", {
    model_profile_ref: "profile_test_adapter_a", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0",
    provider_request_ref: `preq_${sequence}`, continuation_of: continuation,
  }, stepIndex);

// ------------------------------------------------------------- end to end

describe("AI Native gateway · fixture transcripts end to end", () => {
  it("chats without an alpha: plain text streams, completes and is fully typed (HF-V1-04)", async () => {
    const h = harness();
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "Is gate timing different from entry timing?");
    expect(AiNativeTurnReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(receipt.turn.role).toBe("USER");
    expect(receipt.task.state).toBe("RUNNING");
    expect(receipt.attempt.status).toBe("PENDING");
    expect(receipt.attempt.prefix_fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    await h.worker.drain();

    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(types(events)).toEqual([
      "turn.accepted",
      "task.state_changed",
      "snapshot.invalidated",
      "turn.started",
      "text.delta",
      "usage.updated",
      "turn.completed",
      "task.state_changed",
      "snapshot.invalidated",
    ]);
    // F2-04: the invalidation rides in the same append as the change and names the revision it produced.
    const invalidations = events.filter((event) => event.type === "snapshot.invalidated");
    expect(invalidations.map((event) => event.payload)).toEqual([
      { snapshot_revision: 2, reason_code: "TASK_STATE_CHANGED" },
      { snapshot_revision: (await h.sessions.snapshot(USER_A, session.session_id, null)).body.snapshot_revision, reason_code: "TASK_STATE_CHANGED" },
    ]);
    // DX-29 / DX-35: the user turn and its text are in the log; agent events carry the agent turn.
    const accepted = events[0];
    expect(accepted).toMatchObject({ turn_id: receipt.turn.turn_id, task_id: receipt.task.task_id, attempt_id: null });
    expect(accepted.type === "turn.accepted" && accepted.payload).toEqual({
      turn_id: receipt.turn.turn_id, task_id: receipt.task.task_id, client_message_id: receipt.turn.client_message_id,
      text: "Is gate timing different from entry timing?", mode: "ASK", created_at_utc_ms: receipt.turn.created_at_utc_ms,
    });
    expect(receipt.attempt.turn_id).not.toBe(receipt.turn.turn_id);
    for (const event of events.slice(1).filter((item) => item.type !== "snapshot.invalidated")) expect(event.turn_id).toBe(receipt.attempt.turn_id);
    const delta = events.find((event) => event.type === "text.delta");
    expect(delta?.type === "text.delta" && delta.payload.text).toBe(
      "Gate timing va entry timing la hai cau hoi khac nhau. Can chon pham vi truoc khi doc evidence.");
    expect(events.find((event) => event.type === "turn.started")?.payload).toMatchObject({ runtime_label: "TEST_ADAPTER", step_index: 0 });

    const snapshot = (await h.sessions.snapshot(USER_A, session.session_id, "view_main")).body;
    expect(AiNativeSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.axes).toMatchObject({ task: "COMPLETED", approval: "NONE", evidence: "UNBOUND", run: null });
    expect(snapshot.event_cursor).toBe(events.length);
    expect(snapshot.counts).toEqual({ turns: 2, tasks_active: 0, interactions_awaiting: 0 });
    expect(snapshot.usage_summary).toEqual({ availability: "REPORTED", input_total_tokens: 1200, output_tokens: 85 });
    expect(snapshot.available_actions.map((action) => action.action_id)).toEqual([
      "conversation.send", "context.update", "tasks.control", "interactions.reply", "navigation.resolve",
    ]);
    const agentTurn = Object.values(h.store.state.turns).find((turn) => turn.role === "AGENT");
    expect(agentTurn).toMatchObject({ status: "COMPLETED" });
    expect(agentTurn?.text).toContain("Gate timing");
  });

  it("never dispatches a malformed tool call (HF-V1-06, fixture malformed_tool)", async () => {
    const h = harness();
    const spy = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:malformed_tool please");
    await h.worker.drain();
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(types(events)).not.toContain("tool.call.requested");
    expect(types(events)).toContain("turn.failed");
    expect(events.find((event) => event.type === "turn.failed")?.payload).toMatchObject({
      code: "MALFORMED_TOOL_CALL", side_effect_state: "NONE_DISPATCHED", consumer_action: "NEW_ATTEMPT",
    });
    expect(h.store.state.checkpoints.filter((row) => row.kind === "TOOL_REQUEST")).toHaveLength(0);
    expect(spy).not.toHaveBeenCalled();
    const snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    // DX-47: a malformed call can be retried as a new attempt, so the task waits for input.
    expect(snapshot.axes.task).toBe("WAITING_INPUT");
    expect(Object.values(h.store.state.tasks)[0]).toMatchObject({ state: "WAITING_INPUT", state_reason: "MALFORMED_TOOL_CALL" });
    expect(snapshot.pending_attention.map((item) => item.kind)).toContain("PROVIDER_FAILED");
  });

  it("refuses incomplete arguments from a misbehaving bridge and answers FAILED without running anything (HF-V1-06)", async () => {
    const bridge = new ScriptedBridge([
      (h) => [
        started(h, 1),
        ev(h, 2, "tool.call.completed", { tool_call_id: "tc_partial", name: "research.read_session_context", arguments: {}, arguments_complete: false as unknown as true }),
        ev(h, 3, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_partial"], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] }),
      ],
      (h) => [
        started(h, 4, 1, "TOOL_RESULTS"),
        ev(h, 5, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] }, 1),
      ],
    ]);
    const h = harness({ bridge });
    const spy = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    await h.send(session.session_id, "read it");
    await h.worker.drain();
    expect(spy).not.toHaveBeenCalled();
    expect(bridge.submittedTools[0]).toHaveLength(1);
    expect(bridge.submittedTools[0][0]).toMatchObject({ outcome: "FAILED", operation_receipt_ref: null, failure: { code: "TOOL_ARGUMENTS_INCOMPLETE" } });
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(types(events)).not.toContain("tool.call.requested");
    expect(events.find((event) => event.type === "tool.call.completed")?.payload).toMatchObject({ outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INCOMPLETE" });
  });

  it("denies a tool outside the catalog and keeps the turn going", async () => {
    const readTool = loadTranscript("read_tool").map((item) =>
      item.type === "tool.call.completed" ? { ...item, payload: { ...(item.payload as object), name: "research.read_alpha_bytes" } } : item);
    const h = harness({ transcripts: { read_tool: readTool } });
    const spy = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:read_tool");
    await h.worker.drain();
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(spy).not.toHaveBeenCalled();
    expect(types(events)).not.toContain("tool.call.requested");
    expect(events.find((event) => event.type === "tool.call.completed")?.payload).toMatchObject({
      tool_call_id: "tc_read_01", name: "research.read_alpha_bytes", outcome: "DENIED", failure_code: "TOOL_NOT_IN_CATALOG", operation_receipt_ref: null,
    });
    expect(types(events).filter((type) => type === "turn.completed")).toHaveLength(2);
    expect(types(events).slice(-2)).toEqual(["task.state_changed", "snapshot.invalidated"]);
  });

  it("refuses the stock read_tool call to research.read_evidence: its evidence_ref argument is not the v1 schema (NA-05)", async () => {
    const h = harness({ evidence: new FixtureEvidenceReader() });
    const spy = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:read_tool");
    await h.worker.drain();
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(spy).not.toHaveBeenCalled();
    expect(types(events)).not.toContain("tool.call.requested");
    const completed = events.find((event) => event.type === "tool.call.completed");
    expect(completed?.payload).toMatchObject({
      tool_call_id: "tc_read_01", name: "research.read_evidence", outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INVALID", operation_receipt_ref: null,
    });
    expect(completed?.payload).not.toHaveProperty("card");
  });

  it("persists safe validation feedback before forwarding a FAILED result, without dispatching invalid arguments", async () => {
    const transcript = loadTranscript("read_tool").map(item => item.type === "tool.call.completed"
      ? { ...item, payload: { ...(item.payload as object), name: "research.read_session_context", arguments: { components: "PRIVATE_INPUT_VALUE" } } }
      : item);
    const h = harness({ transcripts: { read_tool: transcript } });
    const execute = vi.spyOn(h.tools, "execute");
    const submitted = vi.spyOn(h.bridge, "submitToolResults");
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:read_tool");
    await h.worker.drain();
    const checkpoints = h.store.state.checkpoints.filter(c => c.tool_call_id === "tc_read_01");
    expect(checkpoints.map(c => c.kind)).toEqual(["TOOL_RESULT"]);
    const result = checkpoints[0].payload.result as ToolResult;
    expect(result).toMatchObject({ outcome: "FAILED", operation_receipt_ref: null, failure: { code: "TOOL_ARGUMENTS_INVALID", retryable: false } });
    if (result.outcome === "SUCCEEDED") throw new Error("Expected typed validation failure");
    expect(result.failure.message_safe).toContain("arguments.components: expected array");
    expect(result.failure.message_safe).not.toContain("PRIVATE_INPUT_VALUE");
    expect(submitted.mock.calls[0][1]).toEqual([result]);
    expect(execute).not.toHaveBeenCalled();
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(types(events)).not.toContain("tool.call.requested");
    expect(types(events)).not.toContain("turn.failed");
    expect(types(events).filter(t => t === "turn.completed")).toHaveLength(2);
  });

  it("checkpoints before running an allowed READ tool, runs it once and announces only complete calls", async () => {
    const readTool = loadTranscript("read_tool").map((item) => {
      if (item.type === "tool.call.completed") {
        return { ...item, payload: { ...(item.payload as object), name: "research.read_session_context", arguments: {} } };
      }
      return item;
    });
    const h = harness({ transcripts: { read_tool: readTool } });
    const spy = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:read_tool");
    await h.worker.drain();
    expect(spy).toHaveBeenCalledTimes(1);
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    const requested = events.find((event) => event.type === "tool.call.requested");
    const completed = events.find((event) => event.type === "tool.call.completed");
    expect(requested?.payload).toMatchObject({ name: "research.read_session_context", effect_class: "READ_AUTHORIZED", arguments_complete: true });
    expect(completed?.payload).toMatchObject({ outcome: "SUCCEEDED", failure_code: null });
    const checkpoints = h.store.state.checkpoints.filter((row) => row.tool_call_id === "tc_read_01");
    expect(checkpoints.map((row) => row.kind)).toEqual(["TOOL_REQUEST", "TOOL_RESULT"]);
    expect(requested?.type === "tool.call.requested" && requested.payload.checkpoint_id).toBe(checkpoints[0].checkpoint_id);
    expect(requested!.sequence).toBeLessThan(completed!.sequence);
    // Tool output stays server-side.
    expect(JSON.stringify(events)).not.toContain("pinned_refs");
  });

  it("asks a question, waits durably, and an answer resumes the model without granting compute (HF-V1-07)", async () => {
    const h = harness();
    const submit = vi.spyOn(h.bridge as FixtureBridge, "submitInteractionResult");
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:question_reply what first?");
    await h.worker.drain();

    let snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.axes.task).toBe("WAITING_INPUT");
    expect(snapshot.counts.interactions_awaiting).toBe(1);
    const reply = snapshot.available_actions.find((action) => action.action_id === "interactions.reply");
    expect(reply).toMatchObject({ enabled: true, effect_class: "CONTEXT_ONLY", approval_requirement: "NONE" });
    const interactionId = reply!.target_ref as string;
    const before = snapshot.available_actions.map((action) => [action.action_id, action.effect_class]);
    const toolsBefore = toolsForMode("ASK").map((tool) => tool.name);
    const requested = (await h.activity(session.session_id)).find((event) => event.type === "interaction.requested");
    expect(requested?.type === "interaction.requested" && requested.payload.interaction).toMatchObject({
      interaction_id: interactionId, kind: "clarification", status: "AWAITING_USER", effect: "CONTEXT_ONLY", revision: 1,
    });

    const result = await h.messages.reply(USER_A, interactionId, {
      revision: 1,
      answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }],
      skipped: false,
      idempotency_key: h.key("reply"),
    });
    expect(AiNativeInteractionReplyResultSchema.safeParse(result).success).toBe(true);
    expect(result.interaction).toMatchObject({ status: "ANSWERED", effect: "CONTEXT_ONLY" });
    await h.worker.drain();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][1]).toMatchObject({
      interaction_id: "interaction_example", expected_revision: 1, effect: "CONTEXT_ONLY", request_key: "interaction_example:1",
      response: { kind: "ANSWERED", answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }] },
    });
    snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.axes).toMatchObject({ task: "COMPLETED", approval: "NONE", plan: null, run: null });
    expect(snapshot.available_actions.map((action) => [action.action_id, action.effect_class])).toEqual(before);
    expect(toolsForMode("ASK").map((tool) => tool.name)).toEqual(toolsBefore);
    expect(Object.values(h.store.state.outbox).map((row) => row.kind).sort()).toEqual(["TURN_CONTINUE_INTERACTION", "TURN_START"]);
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(types(events)).toContain("interaction.answered");
  });

  it("accepts free text and skip, and refuses an option that is not on the card", async () => {
    for (const variant of ["free", "skip", "bad"] as const) {
      const h = harness();
      const session = await h.createSession();
      await h.send(session.session_id, "fixture:question_reply");
      await h.worker.drain();
      const interactionId = Object.values(h.store.state.interactions)[0].interaction_id;
      if (variant === "bad") {
        await expectAiNativeError(h.messages.reply(USER_A, interactionId, {
          revision: 1, answers: [{ question_id: "research_focus", option_ids: ["not_on_card"], free_text: null }], skipped: false, idempotency_key: h.key("reply"),
        }), "AI_NATIVE_INTERACTION_INVALID", 400);
        continue;
      }
      const result = await h.messages.reply(USER_A, interactionId, variant === "skip"
        ? { revision: 1, skipped: true, idempotency_key: h.key("reply") }
        : { revision: 1, answers: [{ question_id: "research_focus", option_ids: [], free_text: "Look at the gate first" }], skipped: false, idempotency_key: h.key("reply") });
      expect(result.interaction.status).toBe(variant === "skip" ? "SKIPPED" : "ANSWERED");
      await h.worker.drain();
      expect((await h.sessions.snapshot(USER_A, session.session_id, null)).body.axes.task).toBe("COMPLETED");
    }
  });

  it("refuses a reply from a stale tab with 409 and replays an identical reply (HF-V1-08)", async () => {
    const h = harness();
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:question_reply");
    await h.worker.drain();
    const interactionId = Object.values(h.store.state.interactions)[0].interaction_id;
    const answer = { question_id: "research_focus", option_ids: ["entry_timing"], free_text: null };
    await expectAiNativeError(
      h.messages.reply(USER_A, interactionId, { revision: 2, answers: [answer], skipped: false, idempotency_key: h.key("reply") }),
      "AI_NATIVE_INTERACTION_SUPERSEDED", 409);
    const key = h.key("reply");
    const first = await h.messages.reply(USER_A, interactionId, { revision: 1, answers: [answer], skipped: false, idempotency_key: key });
    const replay = await h.messages.reply(USER_A, interactionId, { revision: 1, answers: [answer], skipped: false, idempotency_key: key });
    expect(replay).toEqual({ ...first, replayed: true });
    await expectAiNativeError(
      h.messages.reply(USER_A, interactionId, { revision: 1, answers: [answer], skipped: false, idempotency_key: h.key("reply") }),
      "AI_NATIVE_INTERACTION_SUPERSEDED", 409);
    await h.worker.drain();
    expect(Object.values(h.store.state.outbox).filter((row) => row.kind === "TURN_CONTINUE_INTERACTION")).toHaveLength(1);
  });

  it("STOP cancels the model attempt only: task STOPPED, turn.cancelled, no run effect, no other bridge call", async () => {
    const bridge = new ScriptedBridge([
      (h) => [started(h, 1), ev(h, 2, "text.delta", { block_index: 0, text: "thinking about it" })],
    ], true);
    const h = harness({ bridge });
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "a long question");
    await bridge.startedPromise;
    const control = await h.messages.control(USER_A, receipt.task.task_id, { control: "STOP", idempotency_key: h.key("stop") });
    expect(AiNativeTaskControlResultSchema.safeParse(control).success).toBe(true);
    expect(control).toMatchObject({ applied: true, reason_code: null, task: { state: "STOPPED", state_reason: "USER_STOP" } });
    await h.worker.drain();

    expect(bridge.cancels).toEqual(["USER"]);
    expect(bridge.calls.filter((call) => call.startsWith("submit"))).toEqual([]);
    const attempt = h.store.state.attempts[receipt.attempt.attempt_id];
    expect(attempt).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_USER" });
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.filter((event) => event.type === "turn.cancelled").map((event) => event.payload)).toEqual([
      { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" },
    ]);
    expect(h.store.state.checkpoints.filter((row) => row.kind === "STOP")).toHaveLength(1);
    expect(Object.values(h.store.state.outbox)).toHaveLength(1);
    // The session is free again: a new message is accepted.
    bridge.started = null;
    await expect(h.send(session.session_id, "next")).resolves.toMatchObject({ task: { state: "RUNNING" } });
  });

  // S12-P2A (QF-SH-06, QF-SH-08): PAUSE now applies (the not-yet-started step is held), RESUME continues it; a second STOP stays not applied.
  it("applies PAUSE (the step is held), RESUME continues it, and a second STOP answers applied: false with a reason", async () => {
    const h = harness();
    const start = vi.spyOn(h.bridge as FixtureBridge, "startTurn");
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "hi");
    const pause = await h.messages.control(USER_A, receipt.task.task_id, { control: "PAUSE", idempotency_key: h.key("pause") });
    expect(pause).toMatchObject({ applied: true, reason_code: null, task: { state: "PAUSED", state_reason: "USER_PAUSE" } });
    await h.worker.drain();
    expect(start).not.toHaveBeenCalled();
    const resume = await h.messages.control(USER_A, receipt.task.task_id, { control: "RESUME", idempotency_key: h.key("resume") });
    expect(resume).toMatchObject({ applied: true, task: { state: "RUNNING" } });
    await h.worker.drain();
    expect(start).toHaveBeenCalledTimes(1);
    const stop = await h.messages.control(USER_A, receipt.task.task_id, { control: "STOP", idempotency_key: h.key("stop") });
    expect(stop).toMatchObject({ applied: false, reason_code: "TASK_ALREADY_TERMINAL", task: { state: "COMPLETED" } });
  });

  it("closes in-band cancel, quota and timeout transcripts typed, with no fallback", async () => {
    const cases = [
      { name: "cancel", last: "turn.cancelled", task: "STOPPED" },
      { name: "quota", last: "turn.failed", task: "WAITING_INPUT", code: "QUOTA_EXCEEDED", action: "WAIT_USER" },
      { name: "timeout", last: "turn.failed", task: "WAITING_INPUT", code: "TIMEOUT", action: "RECONCILE_RECEIPTS_FIRST" },
      { name: "write_proposal", last: "turn.completed", task: "COMPLETED" },
    ] as const;
    for (const item of cases) {
      const h = harness();
      const start = vi.spyOn(h.bridge as FixtureBridge, "startTurn");
      const session = await h.createSession();
      await h.send(session.session_id, `fixture:${item.name}`);
      await h.worker.drain();
      const events = await h.activity(session.session_id);
      expectContractEvents(events);
      expect(types(events).filter((type) => type !== "task.state_changed" && type !== "snapshot.invalidated").at(-1)).toBe(item.last);
      expect((await h.sessions.snapshot(USER_A, session.session_id, null)).body.axes.task).toBe(item.task);
      expect(start).toHaveBeenCalledTimes(1);
      if ("code" in item) {
        expect(events.find((event) => event.type === "turn.failed")?.payload).toMatchObject({ code: item.code, consumer_action: item.action });
      }
    }
  });

  it("fails typed with PROVIDER_UNAVAILABLE when no bridge is configured", async () => {
    const h = harness({ bridge: new UnavailableBridge() });
    const session = await h.createSession();
    await h.send(session.session_id, "hello");
    await h.worker.drain();
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.find((event) => event.type === "turn.failed")?.payload).toMatchObject({ code: "PROVIDER_UNAVAILABLE", side_effect_state: "NONE_DISPATCHED" });
  });
});

// ------------------------------------------------------------------ usage

describe("AI Native usage consumer (HF-V11-23)", () => {
  it("totals the reconnect transcript to 2950, not 6250, and replays nothing twice", async () => {
    const h = harness();
    const resume = vi.spyOn(h.bridge as FixtureBridge, "resumeTurn");
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "fixture:reconnect");
    await h.worker.drain();
    expect(resume).toHaveBeenCalledTimes(1);
    const usage = (await h.sessions.usage(USER_A, session.session_id)).body;
    expect(AiNativeUsageSummarySchema.safeParse(usage).success).toBe(true);
    expect(usage.counters.input_total_tokens).toBe(2950);
    expect(usage.counters.output_tokens).toBe(78);
    expect(usage.availability).toBe("REPORTED");
    expect(usage.tasks[0].attempts[0]).toMatchObject({ attempt_id: receipt.attempt.attempt_id, receipts: 3, final: true });
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(types(events).filter((type) => type === "usage.updated")).toHaveLength(3);
    expect(types(events).filter((type) => type === "turn.completed")).toHaveLength(2);
    const naive = loadTranscript("reconnect")
      .filter((item) => item.type === "usage.updated")
      .reduce((sum, item) => sum + ((item.payload as { receipt: UsageReceiptV1 }).receipt.quantities.input_total_tokens ?? 0), 0);
    expect(naive).toBe(6250);
  });

  it("keeps unreported usage null and only confirmed absence as 0", () => {
    const receiptOf = (name: string) => {
      const transcript = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, `${name}.json`), "utf8")) as Record<string, unknown>[];
      return (transcript.find((item) => item.type === "usage.updated")!.payload as { receipt: UsageReceiptV1 }).receipt;
    };
    const notReported = normalizeReceipt(receiptOf("cache_USAGE_NOT_REPORTED"));
    expect(notReported).toMatchObject({ ordinary_input_tokens: null, cache_read_input_tokens: null, output_tokens: null, availability: "NOT_REPORTED" });
    const noCache = normalizeReceipt(receiptOf("cache_NO_CACHE_SUPPORT"));
    expect(noCache.cache_read_input_tokens).toBe(0);
    expect(aggregateUsage([]).availability).toBe("UNKNOWN");
    expect(aggregateUsage([]).counters.input_total_tokens).toBeNull();
    const partial = aggregateUsage([
      { provider_request_ref: "p1", usage_revision: 1, cumulative: true, final: true, availability: "REPORTED", ordinary_input_tokens: 10, cache_read_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 3 },
      { provider_request_ref: "p2", usage_revision: 1, cumulative: true, final: true, availability: "PARTIAL", ordinary_input_tokens: 5, cache_read_input_tokens: null, cache_write_input_tokens: 0, output_tokens: 1 },
    ]);
    expect(partial).toMatchObject({ availability: "PARTIAL", counters: { ordinary_input_tokens: 15, cache_read_input_tokens: null, input_total_tokens: null, output_tokens: 4 } });
    // S8-D1-F1: one request = (attempt, provider_request_ref); equal refs of two attempts both count.
    const reused = { provider_request_ref: "p1", usage_revision: 1, cumulative: true, final: true, availability: "REPORTED" as const, ordinary_input_tokens: 10, cache_read_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 3 };
    expect(aggregateUsage([{ ...reused, attempt_id: "att_1" }, { ...reused, attempt_id: "att_2" }]).counters).toMatchObject({ input_total_tokens: 20, output_tokens: 6 });
    expect(aggregateUsage([{ ...reused, attempt_id: "att_1" }, { ...reused, attempt_id: "att_1", usage_revision: 2 }]).counters).toMatchObject({ input_total_tokens: 10, output_tokens: 3 });
  });
});

// ---------------------------------------------------------------- context

describe("AI Native context compiler (HF-V11-14)", () => {
  const base = (): ContextCompileInput => ({
    contextManifestRef: "ctx_aaaaaaaaaaaaaaaaaaaa",
    contextRevision: 1,
    manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs: [] }),
    pinnedRefs: [],
    mode: "ASK",
    instructionPack: { ref: CORE_POLICY_PACK.ref, digest: CORE_POLICY_PACK_DIGEST, chars: CORE_POLICY_PACK.content.length },
    tools: toolsForMode("ASK").map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref })),
    recentTurns: [{ turn_id: "trn_x", role: "USER", text: "earlier question" }],
    currentMessage: "what now?",
  });

  it("is deterministic for the same inputs and stable-first ordered", () => {
    const first = compileContext(base());
    const second = compileContext(base());
    expect(second).toEqual(first);
    expect(first.plan.blocks.map((block) => block.kind)).toEqual([
      "TRUSTED_POLICY", "TRUSTED_RUNTIME_REFERENCE", "UNTRUSTED_REFERENCE_DATA", "CURRENT_TASK_DATA",
    ]);
    expect(first.token_estimates).toMatchObject({ estimate: true, method: "CHARS_DIV_4" });
    expect(JSON.stringify(first.plan)).not.toMatch(/what now\?|1790000/);
  });

  it("changes the prefix fingerprint when a stable block digest changes, and not for the user message", () => {
    const reference = compileContext(base()).prefix_fingerprint;
    expect(compileContext({ ...base(), currentMessage: "something else entirely" }).prefix_fingerprint).toBe(reference);
    expect(compileContext({ ...base(), instructionPack: { ...base().instructionPack, digest: `sha256:${"1".repeat(64)}` } }).prefix_fingerprint).not.toBe(reference);
    const pinned = [{ ref_kind: "DATASET" as const, ref: "dataset:btcusdt_1h" }];
    expect(compileContext({
      ...base(),
      pinnedRefs: pinned,
      manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs: pinned }),
    }).prefix_fingerprint).not.toBe(reference);
    expect(compileContext({ ...base(), mode: "BUILD", manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "BUILD", pinnedRefs: [] }) }).prefix_fingerprint).not.toBe(reference);
  });

  it("gives two sends on the same context the same fingerprint", async () => {
    const h = harness();
    const session = await h.createSession();
    const first = await h.send(session.session_id, "one");
    await h.worker.drain();
    const second = await h.send(session.session_id, "two");
    expect(second.attempt.prefix_fingerprint).toBe(first.attempt.prefix_fingerprint);
  });
});

// ------------------------------------------------------- services / policy

describe("AI Native services · isolation, idempotency, CAS", () => {
  it("never lets user B see or act on user A's session (HF-V1-14, in-memory half)", async () => {
    const h = harness();
    const session = await h.createSession();
    const receipt = await h.send(session.session_id, "fixture:question_reply");
    await h.worker.drain();
    const interactionId = Object.values(h.store.state.interactions)[0].interaction_id;
    const missing = await expectAiNativeError(h.sessions.snapshot(USER_B, newAiNativeId("ses"), null), "AI_NATIVE_SESSION_NOT_FOUND", 404);
    const foreign = await expectAiNativeError(h.sessions.snapshot(USER_B, session.session_id, null), "AI_NATIVE_SESSION_NOT_FOUND", 404);
    expect(foreign.message).toBe(missing.message);
    expect(foreign.message).toBe(AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE);
    await expectAiNativeError(h.sessions.activity(USER_B, session.session_id, { after_seq: 0, limit: 10 }), "AI_NATIVE_SESSION_NOT_FOUND", 404);
    await expectAiNativeError(h.sessions.usage(USER_B, session.session_id), "AI_NATIVE_SESSION_NOT_FOUND", 404);
    await expectAiNativeError(h.messages.control(USER_B, receipt.task.task_id, { control: "STOP", idempotency_key: h.key("stop") }), "AI_NATIVE_TASK_NOT_FOUND", 404);
    await expectAiNativeError(h.messages.reply(USER_B, interactionId, { revision: 1, skipped: true, idempotency_key: h.key("reply") }), "AI_NATIVE_INTERACTION_NOT_FOUND", 404);
    await expectAiNativeError(h.sessions.list(USER_B, "ws_a", { limit: 20 }), "AI_NATIVE_SESSION_NOT_FOUND", 404);
    expect((await h.sessions.list(USER_B, "ws_b", { limit: 20 })).items).toEqual([]);
    // Losing workspace membership hides the session from its owner too.
    h.store.removeMember("ws_a", "usr_a");
    await expectAiNativeError(h.sessions.snapshot(USER_A, session.session_id, null), "AI_NATIVE_SESSION_NOT_FOUND", 404);
  });

  it("replays an identical send, refuses a reused key with another body, a stale context and a busy task", async () => {
    const h = harness();
    const session = await h.createSession();
    const request = { client_message_id: "msg-replay-0001", idempotency_key: "send-replay-0001", text: "hello", mode: "ASK" as const, context_revision: 1 };
    const first = await h.messages.send(USER_A, session.session_id, request);
    const replay = await h.messages.send(USER_A, session.session_id, request);
    expect(replay).toEqual({ ...first, replayed: true });
    expect(Object.values(h.store.state.tasks)).toHaveLength(1);
    await expectAiNativeError(h.messages.send(USER_A, session.session_id, { ...request, text: "other" }), "AI_NATIVE_IDEMPOTENCY_CONFLICT", 409);
    await expectAiNativeError(h.send(session.session_id, "busy"), "AI_NATIVE_TASK_BUSY", 409);
    await h.worker.drain();
    await expectAiNativeError(h.send(session.session_id, "stale", { context_revision: 7 }), "AI_NATIVE_REVISION_CONFLICT", 409);
  });

  it("patches context under CAS, binds the pinned component, and never retargets a running task", async () => {
    const h = harness();
    const session = await h.createSession();
    const running = await h.send(session.session_id, "hello");
    await expectAiNativeError(h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 9, pin: [{ ref_kind: "DATASET", ref: "dataset:btc" }] }),
      "AI_NATIVE_REVISION_CONFLICT", 409);
    const patched = await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 1, pin: [{ ref_kind: "DATASET", ref: "dataset:btc" }] });
    expect(patched.context_revision).toBe(2);
    expect(patched.manifest.data).toMatchObject({ state: "BOUND", ref: "dataset:btc" });
    expect(patched.manifest.runtime.state).toBe("UNBOUND");
    expect(h.store.state.tasks[running.task.task_id].binding.context_revision).toBe(1);
    const events = await h.activity(session.session_id);
    expect(events.find((event) => event.type === "context.updated")?.payload).toEqual({ context_revision: 2, changed_components: ["data"] });
  });

  it("lists the owner's sessions newest first with a keyset cursor", async () => {
    const h = harness();
    const created = [];
    for (let index = 0; index < 3; index += 1) created.push(await h.createSession());
    const first = await h.sessions.list(USER_A, "ws_a", { limit: 2 });
    expect(AiNativeSessionListPageSchema.safeParse(first).success).toBe(true);
    expect(first.items.map((item) => item.session_id)).toEqual([created[2].session_id, created[1].session_id]);
    expect(first.next_cursor).not.toBeNull();
    expect(first.coverage).toBe("PARTIAL"); // S12-P20: a cursor means more sessions exist
    const second = await h.sessions.list(USER_A, "ws_a", { limit: 2, cursor: first.next_cursor! });
    expect(second.items.map((item) => item.session_id)).toEqual([created[0].session_id]);
    expect(second.next_cursor).toBeNull();
    expect(second.coverage).toBe("COMPLETE");
    await expectAiNativeError(h.sessions.list(USER_A, "ws_a", { limit: 2, cursor: "not-a-cursor" }), "AI_NATIVE_SESSION_INVALID", 400);
  });
});

// ------------------------------------------------- F1 amendments DX-28…DX-37

/** A failed turn whose first attempt already ran a READ tool; the second attempt sees the same call again. */
function retryBridge() {
  const tool = (h: TurnHandle, sequence: number) =>
    ev(h, sequence, "tool.call.completed", { tool_call_id: "tc_ctx_1", name: "research.read_session_context", arguments: {}, arguments_complete: true });
  const awaitingTools = (h: TurnHandle, sequence: number) =>
    ev(h, sequence, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_ctx_1"], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] });
  return new ScriptedBridge([
    (h) => [started(h, 1), tool(h, 2), awaitingTools(h, 3)],
    (h) => [
      started(h, 4, 1, "TOOL_RESULTS"),
      ev(h, 5, "turn.failed", { error: {
        schema_version: "ai_native.agent_bridge.error.v1", code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT",
        side_effect_state: "TOOL_RESULTS_COMMITTED", auto_fallback: false, message_safe: "provider unavailable",
      } }, 1),
    ],
    (h) => [started(h, 1), tool(h, 2), awaitingTools(h, 3)],
    (h) => [
      started(h, 4, 1, "TOOL_RESULTS"),
      ev(h, 5, "text.delta", { block_index: 0, text: "The gate fires one bar late." }, 1),
      ev(h, 6, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] }, 1),
    ],
  ]);
}

describe("AI Native F1 · retry, accepted turn, busy, reasons, workspace default", () => {
  it("retries a failed turn as attempt 2 of the same agent turn and reuses the tool receipt (DX-30, HF-V1-11 analogue)", async () => {
    const bridge = retryBridge();
    const h = harness({ bridge });
    const spy = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "is the gate late?");
    await h.worker.drain();
    let snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.axes.task).toBe("WAITING_INPUT");
    // DX-52: the retry target rides on its own action; Send names none.
    expect(snapshot.available_actions.find((action) => action.action_id === "turns.retry")?.target_ref).toBe(sent.attempt.turn_id);
    expect(snapshot.available_actions.find((action) => action.action_id === "conversation.send")?.target_ref).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);

    const retried = await h.messages.retry(USER_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    expect(AiNativeTurnReceiptSchema.safeParse(retried).success).toBe(true);
    expect(retried.turn).toEqual(sent.turn);
    expect(retried.attempt).toMatchObject({ turn_id: sent.attempt.turn_id, ordinal: 2, status: "PENDING", prefix_fingerprint: sent.attempt.prefix_fingerprint });
    expect(retried.attempt.attempt_id).not.toBe(sent.attempt.attempt_id);
    expect(retried.task).toMatchObject({ task_id: sent.task.task_id, state: "RUNNING" });
    await h.worker.drain();

    // The tool ran once across both attempts; attempt 2 answered the bridge with attempt 1's receipt.
    expect(spy).toHaveBeenCalledTimes(1);
    expect(bridge.submittedTools).toHaveLength(2);
    const [first, second] = bridge.submittedTools.map((batch) => batch[0]);
    expect(second).toMatchObject({ outcome: "SUCCEEDED", attempt_id: retried.attempt.attempt_id, operation_receipt_ref: first.operation_receipt_ref });
    expect(second.request_key).toBe(`${sent.attempt.turn_id}:${retried.attempt.attempt_id}:tc_ctx_1`);
    const checkpoints = h.store.state.checkpoints.filter((row) => row.tool_call_id === "tc_ctx_1");
    expect(checkpoints.map((row) => [row.kind, row.attempt_id])).toEqual([
      ["TOOL_REQUEST", sent.attempt.attempt_id],
      ["TOOL_RESULT", sent.attempt.attempt_id],
      ["TOOL_RESULT", retried.attempt.attempt_id],
    ]);
    expect(checkpoints[2].payload).toMatchObject({ dispatched: false, reused_checkpoint_id: checkpoints[1].checkpoint_id });

    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(types(events).filter((type) => type === "turn.accepted")).toHaveLength(1);
    expect(types(events).filter((type) => type === "tool.call.requested")).toHaveLength(1);
    const secondAttempt = events.filter((event) => event.attempt_id === retried.attempt.attempt_id);
    expect(secondAttempt.find((event) => event.type === "tool.call.completed")?.payload).toMatchObject({
      outcome: "SUCCEEDED", operation_receipt_ref: first.operation_receipt_ref, summary: "Reused the result of an earlier attempt; the tool did not run again.",
    });
    expect(events.find((event) => event.type === "task.state_changed" && event.payload.reason_code === "USER_RETRY")?.payload)
      .toMatchObject({ from: "WAITING_INPUT", to: "RUNNING" });
    snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.axes.task).toBe("COMPLETED");
    const agentTurn = h.store.state.turns[sent.attempt.turn_id];
    expect(agentTurn).toMatchObject({ status: "COMPLETED", text: "The gate fires one bar late." });
    expect(Object.values(h.store.state.turns)).toHaveLength(2);
    expect(h.store.state.attempts[sent.attempt.attempt_id]).toMatchObject({ status: "FAILED", ordinal: 1 });
  });

  it("replays a retry by key, resolves a user turn id, and refuses what cannot be retried", async () => {
    const h = harness();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "fixture:quota");
    await h.worker.drain();
    await expectAiNativeError(h.messages.retry(USER_B, sent.attempt.turn_id, { idempotency_key: h.key("retry") }), "AI_NATIVE_TURN_NOT_FOUND", 404);
    await expectAiNativeError(h.messages.retry(USER_A, newAiNativeId("trn"), { idempotency_key: h.key("retry") }), "AI_NATIVE_TURN_NOT_FOUND", 404);
    const key = h.key("retry");
    // Hold the worker so attempt 2 stays PENDING until the explicit drain below.
    const kick = vi.spyOn(h.worker, "kick").mockImplementation(() => undefined);
    // A USER turn id resolves to the agent turn of its task.
    const first = await h.messages.retry(USER_A, sent.turn.turn_id, { idempotency_key: key });
    expect(first.attempt).toMatchObject({ turn_id: sent.attempt.turn_id, ordinal: 2 });
    expect(await h.messages.retry(USER_A, sent.turn.turn_id, { idempotency_key: key })).toEqual({ ...first, replayed: true });
    // Attempt 2 is pending / running: nothing to retry yet, and a send is busy.
    await expectAiNativeError(h.messages.retry(USER_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") }), "AI_NATIVE_TURN_NOT_RETRYABLE", 409);
    await expectAiNativeError(h.send(session.session_id, "meanwhile"), "AI_NATIVE_TASK_BUSY", 409);
    kick.mockRestore();
    await h.worker.drain();
    expect(Object.values(h.store.state.attempts).map((row) => row.ordinal).sort()).toEqual([1, 2]);

    // A completed turn is not retryable; an older turn is not retryable once a newer message exists.
    const done = await h.send(session.session_id, "hello");
    await h.worker.drain();
    await expectAiNativeError(h.messages.retry(USER_A, done.attempt.turn_id, { idempotency_key: h.key("retry") }), "AI_NATIVE_TURN_NOT_RETRYABLE", 409);
    await expectAiNativeError(h.messages.retry(USER_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") }), "AI_NATIVE_TURN_NOT_RETRYABLE", 409);
  });

  it("offers Stop and refuses Send as TASK_BUSY while a task runs, then retries the stopped turn (DX-37, DX-30)", async () => {
    const bridge = new ScriptedBridge([
      (h) => [started(h, 1), ev(h, 2, "text.delta", { block_index: 0, text: "thinking" })],
      (h) => [started(h, 1), ev(h, 2, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] })],
    ], false);
    let release: () => void = () => undefined;
    const hang = new Promise<void>((resolveHang) => { release = resolveHang; });
    const original = bridge.streamTurn.bind(bridge);
    let calls = 0;
    bridge.streamTurn = async function* (handle, options = {}) {
      calls += 1;
      yield* original(handle, options);
      if (calls === 1) {
        await Promise.race([hang, new Promise<void>((resolveAbort) => options.signal?.addEventListener("abort", () => resolveAbort(), { once: true }))]);
      }
    } as typeof bridge.streamTurn;
    const h = harness({ bridge });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "a long question");
    await bridge.startedPromise;
    const snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    // DX-37: Send is refused as TASK_BUSY while the task runs; Stop is offered.
    expect(snapshot.available_actions.find((action) => action.action_id === "conversation.send")).toMatchObject({
      enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY",
    });
    expect(snapshot.available_actions.find((action) => action.action_id === "tasks.control")).toMatchObject({
      enabled: true, reason_code: "AI_NATIVE_REASON_NONE", target_ref: sent.task.task_id,
    });
    await expectAiNativeError(h.send(session.session_id, "second question"), "AI_NATIVE_TASK_BUSY", 409);
    await h.messages.control(USER_A, sent.task.task_id, { control: "STOP", idempotency_key: h.key("stop") });
    release();
    await h.worker.drain();
    expect(h.store.state.attempts[sent.attempt.attempt_id].status).toBe("CANCELLED");
    const retried = await h.messages.retry(USER_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    expect(retried.task.state).toBe("RUNNING");
    expect(retried.task.stopped_at_utc_ms).toBeNull();
    await h.worker.drain();
    expect((await h.sessions.snapshot(USER_A, session.session_id, null)).body.axes.task).toBe("COMPLETED");
  });

  it("emits only closed reasons: NONE when enabled, NO_TASK / TASK_NOT_RUNNING / INTERACTION_STALE otherwise (DX-31)", async () => {
    const h = harness();
    const session = await h.createSession();
    const empty = (await h.sessions.snapshot(USER_A, session.session_id, null)).body.available_actions;
    expect(empty.map((action) => [action.action_id, action.enabled, action.reason_code])).toEqual([
      ["conversation.send", true, "AI_NATIVE_REASON_NONE"],
      ["context.update", true, "AI_NATIVE_REASON_NONE"],
      ["tasks.control", false, "AI_NATIVE_REASON_NO_TASK"],
      ["interactions.reply", false, "AI_NATIVE_REASON_NO_TASK"],
      ["navigation.resolve", true, "AI_NATIVE_REASON_NONE"],
    ]);
    await h.send(session.session_id, "hello");
    await h.worker.drain();
    const done = (await h.sessions.snapshot(USER_A, session.session_id, null)).body.available_actions;
    expect(done.find((action) => action.action_id === "tasks.control")).toMatchObject({ reason_code: "AI_NATIVE_REASON_TASK_NOT_RUNNING", reason_detail: "task COMPLETED" });
    expect(done.find((action) => action.action_id === "interactions.reply")).toMatchObject({ reason_code: "AI_NATIVE_REASON_INTERACTION_STALE" });
    for (const action of [...empty, ...done]) {
      expect(AI_NATIVE_ACTION_REASON_CODES).toContain(action.reason_code);
      expect(action.enabled).toBe(action.reason_code === "AI_NATIVE_REASON_NONE");
    }
  });

  it("creates a session in the Portal session's workspace when none is named, and lists it under that id (DX-28)", async () => {
    const h = harness();
    const created = await h.sessions.create(USER_A, { mode: "ASK", idempotency_key: h.key("create") }, "ws_a");
    expect(created.session.workspace_id).toBe("ws_a");
    // S12-P2B (DX-P2B-06, P1-C D5): a named workspace must be the Portal session's; naming another is the neutral 404.
    await expectAiNativeError(h.sessions.create(USER_A, { workspace_id: "ws_a", mode: "ASK", idempotency_key: h.key("create") }, "ws_b"), "AI_NATIVE_SESSION_NOT_FOUND", 404);
    const page = await h.sessions.list(USER_A, "ws_a", { limit: 20 });
    expect(AiNativeSessionListPageSchema.safeParse(page).success).toBe(true);
    expect(page.workspace_id).toBe("ws_a");
    expect(page.items.map((item) => item.session_id)).toContain(created.session.session_id);
    await expectAiNativeError(h.sessions.create(USER_A, { mode: "ASK", idempotency_key: h.key("create") }, "ws_b"), "AI_NATIVE_SESSION_NOT_FOUND", 404);
  });

  it("binds the data component from dataset, symbol, clock and range pins (DX-32)", async () => {
    const h = harness();
    const session = await h.createSession();
    const patched = await h.sessions.patchContext(USER_A, session.session_id, {
      expected_revision: 1,
      pin: [{ ref_kind: "DATASET", ref: "binance_um_btcusdt" }, { ref_kind: "SYMBOL", ref: "BTCUSDT" }, { ref_kind: "CLOCK", ref: "1h" }, { ref_kind: "RANGE", ref: "3M" }],
    });
    expect(patched.manifest.data).toMatchObject({ state: "BOUND", summary: "4 refs pinned, not resolved yet" });
    expect(patched.pinned_refs.map((ref) => ref.ref_kind).sort()).toEqual(["CLOCK", "DATASET", "RANGE", "SYMBOL"]);
    const clockOnly = await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 2, unpin: [{ ref_kind: "RANGE", ref: "3M" }] });
    expect(clockOnly.pinned_refs.map((ref) => ref.ref_kind).sort()).toEqual(["CLOCK", "DATASET", "SYMBOL"]);
    const events = await h.activity(session.session_id);
    expect(events.filter((event) => event.type === "context.updated").map((event) => event.payload)).toEqual([
      { context_revision: 2, changed_components: ["data"] },
      { context_revision: 3, changed_components: ["data"] },
    ]);
  });
});

describe("AI Native policy, ids, gate and fan-out", () => {
  it("never lets the model self-grant approval, apply, register or export, in either mode", () => {
    for (const mode of ["ASK", "BUILD"] as const) {
      for (const effect of ["APPROVE_DISPATCH", "APPLY_WORKSPACE", "REGISTER_DRAFT", "EXPORT_NEW_PROVIDER", "ACTIVATE_PUBLISH_BROKER_WRITE", "TASK_CONTROL"] as const) {
        expect(modelMayInvoke(effect, mode).allowed).toBe(false);
      }
      expect(modelMayInvoke("READ_AUTHORIZED", mode).allowed).toBe(true);
    }
    expect(modelMayInvoke("PREVIEW_CANDIDATE", "ASK").allowed).toBe(false);
    expect(checkToolCall({ name: "research.read_session_context", arguments: { components: ["data"] }, arguments_complete: true }, "ASK").ok).toBe(true);
    expect(checkToolCall({ name: "research.read_session_context", arguments: { sql: "select 1" }, arguments_complete: true }, "ASK"))
      .toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
  });

  it("mints opaque prefixed base32 ids and reads the fixture directive only by name", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newAiNativeId("ses")));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(AiNativeIdPattern);
    expect(fixtureDirective("please fixture:question_reply now")).toBe("question_reply");
    expect(fixtureDirective("fixture:../../etc")).toBeNull();
    expect(fixtureDirective("no directive")).toBeNull();
  });

  it("ignores the directive when the fixture flag is off", async () => {
    const h = harness({ fixtureFlag: false });
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:quota");
    await h.worker.drain();
    expect(types(await h.activity(session.session_id))).toContain("turn.completed");
  });

  it("answers 404 AI_NATIVE_NOT_ENABLED with the neutral message when the flag is off", () => {
    const guard = new AiNativeEnabledGuard({ FEATURE_AI_NATIVE: "false" });
    let caught: unknown;
    try { guard.canActivate(); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(AiNativeError);
    expect(caught).toMatchObject({ code: "AI_NATIVE_NOT_ENABLED", status: 404, message: AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE });
    expect(new AiNativeEnabledGuard({ FEATURE_AI_NATIVE: "true" }).canActivate()).toBe(true);
  });

  it("caps live viewers per session at 20", () => {
    const fanout = new AiNativeEventsFanout();
    const stops = Array.from({ length: AI_NATIVE_MAXIMUM_VIEWERS_PER_SESSION }, () => fanout.subscribe("ses_x", () => undefined));
    expect(() => fanout.subscribe("ses_x", () => undefined)).toThrow(AiNativeError);
    stops[0]();
    expect(() => fanout.subscribe("ses_x", () => undefined)).not.toThrow();
  });
});

// ------------------------------------------------------- F2 (B8, DX-39, DX-47, F2-04…F2-07)

/** One attempt that fails with the given bridge error at step 0. */
function failingBridge(code: string, retryable: boolean, action: string) {
  return new ScriptedBridge([
    (h) => [
      started(h, 1),
      ev(h, 2, "turn.failed", { error: {
        schema_version: "ai_native.agent_bridge.error.v1", code, retryable, consumer_action: action,
        side_effect_state: "NONE_DISPATCHED", auto_fallback: false, message_safe: "the provider failed",
      } } as never),
    ],
    (h) => [started(h, 1), ev(h, 2, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] })],
  ]);
}

describe("AI Native F2 · task state after a failed attempt, retry target, invalidation, mode, context states", () => {
  it("moves the task to WAITING_INPUT with the bare code after a recoverable failure and offers Retry on that turn (B8, DX-47)", async () => {
    const h = harness({ bridge: failingBridge("PROVIDER_UNAVAILABLE", true, "NEW_ATTEMPT") });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "is the gate late?");
    await h.worker.drain();
    const task = h.store.state.tasks[sent.task.task_id];
    expect(task).toMatchObject({ state: "WAITING_INPUT", state_reason: "PROVIDER_UNAVAILABLE" });
    expect(task.state_reason).not.toMatch(/^PROVIDER_PROVIDER_/);
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.filter((event) => event.type === "task.state_changed").at(-1)?.payload).toEqual({
      task_id: sent.task.task_id, from: "RUNNING", to: "WAITING_INPUT", reason_code: "PROVIDER_UNAVAILABLE",
    });
    const snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.axes.task).toBe("WAITING_INPUT");
    expect(snapshot.pending_attention).toContainEqual({ kind: "PROVIDER_FAILED", ref: sent.attempt.attempt_id });
    expect(snapshot.available_actions.find((action) => action.action_id === "turns.retry")).toMatchObject({
      enabled: true, reason_code: "AI_NATIVE_REASON_NONE", target_ref: sent.attempt.turn_id, effect_class: "CHAT",
    });
    expect(snapshot.available_actions.find((action) => action.action_id === "conversation.send")).toMatchObject({
      enabled: true, reason_code: "AI_NATIVE_REASON_NONE", target_ref: null,
    });
    // Recoverable: the retry is accepted from WAITING_INPUT and completes.
    const retried = await h.messages.retry(USER_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    expect(retried.attempt.ordinal).toBe(2);
    await h.worker.drain();
    const after = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(after.axes.task).toBe("COMPLETED");
    expect(after.available_actions.find((action) => action.action_id === "conversation.send")?.target_ref).toBeNull();
    expect(after.available_actions.some((action) => action.action_id === "turns.retry")).toBe(false);
  });

  it("keeps FAILED for a non-recoverable failure, with the bare code as reason (DX-47)", async () => {
    const h = harness({ bridge: failingBridge("AUTH_REVOKED", false, "RECONNECT_CONNECTION") });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "hello");
    await h.worker.drain();
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "FAILED", state_reason: "AUTH_REVOKED" });
    const failed = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(failed.pending_attention.map((item) => item.kind)).toContain("PROVIDER_FAILED");
    // DX-52: nothing to retry from a non-recoverable FAILED task.
    expect(failed.available_actions.some((action) => action.action_id === "turns.retry")).toBe(false);
    // DX-54 (F4-01): the service refuses what the affordance does not offer.
    await expectAiNativeError(h.messages.retry(USER_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") }), "AI_NATIVE_TURN_NOT_RETRYABLE", 409);
    expect(isRecoverableFailure({ retryable: false, consumer_action: "NONE" })).toBe(false);
    expect(isRecoverableFailure({ retryable: false, consumer_action: "RECONNECT_CONNECTION" })).toBe(false);
    expect(isRecoverableFailure({ retryable: false, consumer_action: "WAIT_USER" })).toBe(true);
    expect(isRecoverableFailure({ retryable: true, consumer_action: "NONE" })).toBe(true);
  });

  it("names the stopped turn as the Retry target after a cancelled attempt (DX-39)", async () => {
    const h = harness();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "fixture:cancel");
    await h.worker.drain();
    const snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.axes.task).toBe("STOPPED");
    expect(snapshot.available_actions.find((action) => action.action_id === "turns.retry")).toMatchObject({
      enabled: true, reason_code: "AI_NATIVE_REASON_NONE", target_ref: sent.attempt.turn_id, effect_class: "CHAT",
    });
    expect(snapshot.available_actions.find((action) => action.action_id === "conversation.send")?.target_ref).toBeNull();
  });

  it("emits snapshot.invalidated on a context patch, a task move and an attempt end, never on a delta (F2-04)", async () => {
    const h = harness();
    const session = await h.createSession();
    await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 1, pin: [{ ref_kind: "DATASET", ref: "crypto-binance-1m" }] });
    const afterPatch = await h.activity(session.session_id);
    expectContractEvents(afterPatch);
    expect(afterPatch.map((event) => [event.type, event.payload])).toEqual([
      ["context.updated", { context_revision: 2, changed_components: ["data"] }],
      ["snapshot.invalidated", { snapshot_revision: 2, reason_code: "CONTEXT_UPDATED", components: ["data"] }],
    ]);
    await h.send(session.session_id, "fixture:question_reply");
    await h.worker.drain();
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    // Every invalidation directly follows the append that caused it; no delta, usage or tool row is followed by one.
    events.forEach((event, index) => {
      if (event.type !== "snapshot.invalidated") return;
      expect(["context.updated", "interaction.requested", "interaction.answered", "task.state_changed", "turn.completed", "turn.failed", "turn.cancelled"]).toContain(events[index - 1].type);
    });
    expect(events.filter((event, index) => event.type === "text.delta" && events[index + 1]?.type === "snapshot.invalidated")).toHaveLength(0);
    const reasons = events.filter((event) => event.type === "snapshot.invalidated").map((event) => (event.payload as { reason_code: string }).reason_code);
    expect(reasons).toEqual(["CONTEXT_UPDATED", "TASK_STATE_CHANGED", "INTERACTION_CHANGED", "TASK_STATE_CHANGED"]);
    // The fan-out published the same rows the Activity read returns.
    const snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    const last = events.filter((event) => event.type === "snapshot.invalidated").at(-1)!;
    expect((last.payload as { snapshot_revision: number }).snapshot_revision).toBe(snapshot.snapshot_revision);
  });

  it("emits snapshot.invalidated INTERACTION_CHANGED when an interaction is created, answered or superseded (F3 N3)", async () => {
    const invalidationAfter = (events: AiNativeEvent[], type: string) => {
      const index = events.findIndex((event) => event.type === type);
      const next = events.slice(index + 1).find((event) => event.type === "snapshot.invalidated");
      return next?.payload as { snapshot_revision: number; reason_code: string } | undefined;
    };
    // Created: the gateway's own append of interaction.requested carries the invalidation.
    const h = harness();
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:question_reply");
    await h.worker.drain();
    let events = await h.activity(session.session_id);
    expectContractEvents(events);
    const requestedAt = events.findIndex((event) => event.type === "interaction.requested");
    expect(events[requestedAt + 1]).toMatchObject({ type: "snapshot.invalidated", payload: { reason_code: "INTERACTION_CHANGED" } });
    // Answered: the reply's append names the interaction change.
    const interactionId = (await h.sessions.snapshot(USER_A, session.session_id, null)).body.available_actions.find((action) => action.action_id === "interactions.reply")?.target_ref as string;
    const before = events.length;
    await h.messages.reply(USER_A, interactionId, { revision: 1, answers: [], skipped: true, idempotency_key: h.key("reply") });
    events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.slice(before).map((event) => event.type)).toEqual(["interaction.answered", "task.state_changed", "snapshot.invalidated"]);
    expect(invalidationAfter(events.slice(before), "interaction.answered")?.reason_code).toBe("INTERACTION_CHANGED");
    await h.worker.drain();

    // Superseded by a new message: no interaction event of its own, the store records the row change.
    const s2 = await h.createSession();
    await h.send(s2.session_id, "fixture:question_reply");
    await h.worker.drain();
    const mark = (await h.activity(s2.session_id)).length;
    await h.send(s2.session_id, "a different question");
    const superseded = (await h.activity(s2.session_id)).slice(mark);
    for (const event of superseded) expect(AiNativeEventSchema.safeParse(event).success).toBe(true);
    expect(Object.values(h.store.state.interactions).filter((row) => row.session_id === s2.session_id).map((row) => row.status)).toEqual(["SUPERSEDED"]);
    expect(superseded.filter((event) => event.type === "snapshot.invalidated").map((event) => (event.payload as { reason_code: string }).reason_code)[0]).toBe("INTERACTION_CHANGED");
    await h.worker.drain();

    // Superseded by Stop while the question is open.
    const s3 = await h.createSession();
    const sent = await h.send(s3.session_id, "fixture:question_reply");
    await h.worker.drain();
    const stopMark = (await h.activity(s3.session_id)).length;
    await h.messages.control(USER_A, sent.task.task_id, { control: "STOP", idempotency_key: h.key("stop") });
    const stopped = (await h.activity(s3.session_id)).slice(stopMark);
    expect(stopped.map((event) => event.type).slice(0, 2)).toEqual(["task.state_changed", "snapshot.invalidated"]);
    expect((stopped[1].payload as { reason_code: string }).reason_code).toBe("INTERACTION_CHANGED");
    // A Stop with no open question stays a task move.
    const s4 = await h.createSession();
    const plain = await h.send(s4.session_id, "fixture:cancel");
    await h.worker.drain();
    expect(plain.task.task_id).toBeTruthy();
    const plainReasons = (await h.activity(s4.session_id)).filter((event) => event.type === "snapshot.invalidated").map((event) => (event.payload as { reason_code: string }).reason_code);
    expect(plainReasons).not.toContain("INTERACTION_CHANGED");
  });

  it("offers turns.retry only after a FAILED or CANCELLED attempt while the task waits for input or is stopped (DX-52)", () => {
    const at = (taskState: Parameters<typeof availableActions>[0]["taskState"], retryTurnId: string | null) =>
      availableActions({ contextRevision: 3, taskId: "tsk_aaaaaaaaaaaaaaaaaaaa", taskState, awaitingInteractionId: null, retryTurnId })
        .find((action) => action.action_id === "turns.retry");
    const turn = "trn_bbbbbbbbbbbbbbbbbbbb";
    expect(at("WAITING_INPUT", turn)).toEqual({
      action_id: "turns.retry", target_ref: turn, context_revision: 3, enabled: true, reason_code: "AI_NATIVE_REASON_NONE",
      required_inputs: ["idempotency_key"], approval_requirement: "NONE", effect_class: "CHAT", cost_summary: null, navigation_target: null,
    });
    expect(at("STOPPED", turn)?.target_ref).toBe(turn);
    for (const state of ["RUNNING", "FAILED", "COMPLETED", "PAUSED"] as const) expect(at(state, turn), state).toBeUndefined();
    expect(at("WAITING_INPUT", null)).toBeUndefined();
    for (const action of availableActions({ contextRevision: 3, taskId: "tsk_aaaaaaaaaaaaaaaaaaaa", taskState: "WAITING_INPUT", awaitingInteractionId: null, retryTurnId: turn })) {
      if (action.action_id === "conversation.send") expect(action.target_ref).toBeNull();
    }
  });

  it("persists Ask / Build through context.update and returns it in the snapshot (F2-05)", async () => {
    const h = harness();
    const session = await h.createSession("ASK");
    expect((await h.sessions.snapshot(USER_A, session.session_id, null)).body.context.mode).toBe("ASK");
    const patched = await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 1, mode: "BUILD" });
    expect(patched.context_revision).toBe(2);
    expect(patched.manifest.intent).toMatchObject({ state: "BOUND", ref: "mode:build" });
    const snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(AiNativeSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.context.mode).toBe("BUILD");
    expect((await h.sessions.list(USER_A, "ws_a", { limit: 5 })).items[0].mode).toBe("BUILD");
    // The same mode again changes nothing.
    expect((await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 2, mode: "BUILD" })).context_revision).toBe(2);
  });

  it("resolves navigation with the browser's allowlisted target keys (F2-06)", async () => {
    const h = harness();
    const session = await h.createSession();
    const navigation = (await h.sessions.snapshot(USER_A, session.session_id, null)).body.available_actions.find((action) => action.action_id === "navigation.resolve");
    expect(navigation?.navigation_target).toEqual({ target_key: "ai_native_loop", ref: null });
    expect(["ai_native_loop", "ai_native_start", "ai_native_session"]).toContain(navigation?.navigation_target?.target_key);
  });

  it("marks a refused pin DENIED without echoing its ref, and an upstream change STALE until re-pinned (F2-07)", async () => {
    const secret = { ref_kind: "RUN" as const, ref: "run_private_7f2a" };
    const h = harness({ access: new DenyListRefAccess([secret]) });
    const session = await h.createSession();
    const denied = await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 1, pin: [secret, { ref_kind: "DATASET", ref: "crypto-binance-1m" }] });
    expect(denied.manifest.evidence).toMatchObject({ state: "DENIED", ref: null, summary: DENIED_SUMMARY });
    expect(JSON.stringify(denied.manifest)).not.toContain("run_private_7f2a");
    expect(denied.manifest.data).toMatchObject({ state: "BOUND", ref: "crypto-binance-1m" });
    expect(denied.pinned_refs).toContainEqual(secret);
    // Created with the same pin as initial context: DENIED as well.
    const created = await h.sessions.create(USER_A, { workspace_id: "ws_a", mode: "ASK", idempotency_key: h.key("create"), initial_context: { refs: [secret] } }, "ws_a");
    expect((await h.sessions.snapshot(USER_A, created.session.session_id, null)).body.context.manifest.evidence.state).toBe("DENIED");

    // STALE: an upstream change to the dataset touches the data component only.
    const marked = await h.sessions.invalidateRefs(session.session_id, [{ ref_kind: "DATASET", ref: "crypto-binance-1m" }]);
    expect(marked).toEqual(["data"]);
    let snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.context.revision).toBe(3);
    expect(snapshot.context.manifest.data).toMatchObject({ state: "STALE", ref: "crypto-binance-1m", summary: STALE_SUMMARY });
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.slice(-2).map((event) => [event.type, event.payload])).toEqual([
      ["context.updated", { context_revision: 3, changed_components: ["data"] }],
      ["snapshot.invalidated", { snapshot_revision: snapshot.snapshot_revision, reason_code: "CONTEXT_UPDATED", components: ["data"] }],
    ]);
    expect(await h.sessions.invalidateRefs(session.session_id, [{ ref_kind: "DATASET", ref: "not-pinned" }])).toEqual([]);
    // An unrelated patch keeps the STALE component; re-pinning the data refreshes it.
    await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 3, mode: "BUILD" });
    snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.context.manifest.data.state).toBe("STALE");
    await h.sessions.patchContext(USER_A, session.session_id, { expected_revision: 4, pin: [{ ref_kind: "CLOCK", ref: "1h" }] });
    snapshot = (await h.sessions.snapshot(USER_A, session.session_id, null)).body;
    expect(snapshot.context.manifest.data).toMatchObject({ state: "BOUND", summary: "2 refs pinned, not resolved yet" });
    expect(snapshot.context.manifest.evidence.state).toBe("DENIED");
  });
});

// ------------------------------------------------------ NA-05 evidence slice

const PINNED_RUN = "rrun_0a05000000000000000000000000beef";
const FIXTURE_HUB = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "../evidence/research_evidence_hub.fixture.json"), "utf8"));

async function pinRun(h: ReturnType<typeof harness>, sessionId: string, ref = PINNED_RUN, refKind: "RUN" | "EVIDENCE" = "RUN") {
  const snapshot = (await h.sessions.snapshot(USER_A, sessionId, null)).body;
  return h.sessions.patchContext(USER_A, sessionId, { expected_revision: snapshot.context.revision, pin: [{ ref_kind: refKind, ref }] });
}

describe("AI Native NA-05 · research.read_evidence through the gateway", () => {
  it("registers research.read_evidence as a READ tool with a strict rrun_ argument schema (DX-62)", () => {
    // S2 appends research READ tools after these two (DX-69); the NA-05 head of the catalog is unchanged.
    expect(toolsForMode("ASK").map((tool) => tool.name).slice(0, 2)).toEqual(["research.read_session_context", "research.read_evidence"]);
    // S2 appends research READ tools after these two (DX-69); the NA-05 head of the catalog is unchanged.
    expect(toolsForMode("BUILD").map((tool) => tool.name).slice(0, 2)).toEqual(["research.read_session_context", "research.read_evidence"]);
    const check = (args: unknown) => checkToolCall({ name: "research.read_evidence", arguments: args, arguments_complete: true }, "ASK");
    expect(check({ run_id: PINNED_RUN })).toMatchObject({ ok: true, tool: { effect_class: "READ_AUTHORIZED", arguments_schema_ref: "ai_native.tool.read_evidence.args.v1" } });
    expect(check({ run_id: PINNED_RUN, sections: ["core", "summary"] }).ok).toBe(true);
    for (const bad of [
      { run_id: "run_p17_probe_7f2a" },
      { run_id: PINNED_RUN.toUpperCase() },
      { run_id: `${PINNED_RUN}0` },
      { run_id: PINNED_RUN, sections: [] },
      { run_id: PINNED_RUN, sections: ["core", "core"] },
      { run_id: PINNED_RUN, sections: ["series"] },
      { run_id: PINNED_RUN, workspace_id: "ws_b" },
      { evidence_ref: "evidence_ref_server_resolvable" },
    ]) {
      expect(check(bad), JSON.stringify(bad)).toMatchObject({ ok: false, outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INVALID" });
    }
  });

  it("denies an unpinned run as TOOL_REF_NOT_PINNED and reads nothing (DX-62)", async () => {
    const evidence = new FixtureEvidenceReader();
    const read = vi.spyOn(evidence, "read");
    const h = harness({ evidence });
    const session = await h.createSession();
    // A different run and an EVIDENCE ref with the same id do not count as a pinned RUN.
    await pinRun(h, session.session_id, "rrun_ffff000000000000000000000000ffff");
    await pinRun(h, session.session_id, PINNED_RUN, "EVIDENCE");
    await h.send(session.session_id, "fixture:read_evidence");
    await h.worker.drain();
    expect(read).not.toHaveBeenCalled();
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    const completed = events.find((event) => event.type === "tool.call.completed");
    expect(completed?.payload).toEqual({
      tool_call_id: "tc_evidence_01", name: "research.read_evidence", outcome: "DENIED",
      operation_receipt_ref: expect.stringMatching(AiNativeIdPattern), truncated: false,
      failure_code: "TOOL_REF_NOT_PINNED", summary: "Pin the run in Context before reading its evidence.",
    });
    const result = h.store.state.checkpoints.find((row) => row.kind === "TOOL_RESULT" && row.tool_call_id === "tc_evidence_01");
    expect(result?.payload).not.toHaveProperty("card");
    expect(result?.payload.result).toMatchObject({ outcome: "DENIED", failure: { code: "TOOL_REF_NOT_PINNED", retryable: false } });
    // The model still gets an answer and the turn ends normally.
    expect(events.filter((event) => event.type === "turn.completed").map((event) => event.payload)).toMatchObject([
      { terminal_reason: "AWAITING_TOOL_RESULTS" }, { terminal_reason: "END_TURN" },
    ]);
  });

  it("reads a pinned run from the labelled FIXTURE reader, persists the card, streams it, and a reload rebuilds it (DX-63, DX-64)", async () => {
    const evidence = new FixtureEvidenceReader();
    const read = vi.spyOn(evidence, "read");
    const h = harness({ evidence });
    const session = await h.createSession();
    await pinRun(h, session.session_id);
    const live: AiNativeEvent[] = [];
    const stop = h.fanout.subscribe(session.session_id, (event) => live.push(event));
    await h.send(session.session_id, "fixture:read_evidence");
    await h.worker.drain();
    stop();

    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0]).toMatchObject({ actorUserId: "usr_a", workspaceId: "ws_a", runId: PINNED_RUN });
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    expect(events.find((event) => event.type === "tool.call.requested")?.payload)
      .toMatchObject({ name: "research.read_evidence", effect_class: "READ_AUTHORIZED", summary: "Read the evidence of a pinned run" });
    const completed = events.find((event) => event.type === "tool.call.completed");
    expect(completed?.type === "tool.call.completed" && completed.payload).toMatchObject({
      name: "research.read_evidence", outcome: "SUCCEEDED", failure_code: null,
      summary: `Read FIXTURE evidence of ${PINNED_RUN}: readiness ${FIXTURE_HUB.readiness}, availability ${FIXTURE_HUB.availability.state}`,
    });
    const card = completed?.type === "tool.call.completed" && completed.payload.card?.kind === "EVIDENCE" ? completed.payload.card : undefined;
    expect(card).toEqual({
      kind: "EVIDENCE",
      source_kind: "FIXTURE",
      run_id: PINNED_RUN,
      workspace_id: "ws_a",
      revision: FIXTURE_HUB.revision,
      etag: FIXTURE_HUB.etag,
      readiness: FIXTURE_HUB.readiness,
      availability: FIXTURE_HUB.availability,
      as_of_utc_ms: FIXTURE_HUB.as_of_utc_ms,
      read_at_utc_ms: expect.any(Number),
      data: FIXTURE_HUB.core.data,
      claims: "NOT_READ",
      open_path: `/research/quantbt/runs/${PINNED_RUN}/evidence`,
    });
    // Typed absence stays null, never coerced (the captured Hub publishes no revision and no OOS count).
    expect(card?.revision).toBeNull();
    expect(card?.data.oos_observation_count).toBeNull();
    // SSE carried the same card the Activity log holds.
    expect(live.find((event) => event.type === "tool.call.completed")).toEqual(completed);

    // The model received bounded, untrusted content of the requested sections only.
    const result = h.store.state.checkpoints.find((row) => row.kind === "TOOL_RESULT" && row.tool_call_id === "tc_evidence_01");
    expect(result?.payload.card).toEqual(card);
    const output = (result?.payload.result as ToolResult & { outcome: "SUCCEEDED" }).output;
    expect(output).toMatchObject({ kind: "INLINE_BOUNDED", content_trust: "UNTRUSTED_TOOL_OUTPUT", truncated: false });
    expect(output.content!.length).toBeLessThanOrEqual(8_192);
    const content = JSON.parse(output.content!);
    expect(Object.keys(content)).toEqual(["source_kind", "run_id", "workspace_id", "revision", "etag", "claims", "availability", "summary"]);
    expect(content.summary.metrics).toEqual(FIXTURE_HUB.metrics);
    expect(JSON.stringify(events)).not.toContain("UNTRUSTED_TOOL_OUTPUT");

    const delta = events.find((event) => event.type === "text.delta");
    expect(delta?.type === "text.delta" && delta.payload.text).toContain(PINNED_RUN);
    expect(types(events).filter((type) => type === "turn.completed")).toHaveLength(2);

    // Simulated reload: a fresh service over the same store rebuilds the card and labels the session.
    const reloaded = new AiNativeSessionService(h.store, new AiNativeEventsFanout(), h.clock, undefined, evidence);
    const page = await reloaded.activity(USER_A, session.session_id, { after_seq: 0, limit: 200 });
    expect(page.body.items.find((event) => event.type === "tool.call.completed")).toEqual(completed);
    const snapshot = (await reloaded.snapshot(USER_A, session.session_id, null)).body;
    expect(AiNativeSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.evidence_source).toBe("FIXTURE");
    expect(snapshot.axes.task).toBe("COMPLETED");
  });

  it("carries the card of an earlier attempt into a retry without reading again", async () => {
    const tool = (h: TurnHandle, sequence: number) =>
      ev(h, sequence, "tool.call.completed", { tool_call_id: "tc_ev_1", name: "research.read_evidence", arguments: { run_id: PINNED_RUN }, arguments_complete: true });
    const awaiting = (h: TurnHandle, sequence: number) =>
      ev(h, sequence, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_ev_1"], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] });
    const bridge = new ScriptedBridge([
      (h) => [started(h, 1), tool(h, 2), awaiting(h, 3)],
      (h) => [started(h, 4, 1, "TOOL_RESULTS"), ev(h, 5, "turn.failed", { error: {
        schema_version: "ai_native.agent_bridge.error.v1", code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT",
        side_effect_state: "TOOL_RESULTS_COMMITTED", auto_fallback: false, message_safe: "provider unavailable",
      } }, 1)],
      (h) => [started(h, 1), tool(h, 2), awaiting(h, 3)],
      (h) => [started(h, 4, 1, "TOOL_RESULTS"), ev(h, 5, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] }, 1)],
    ]);
    const evidence = new FixtureEvidenceReader();
    const read = vi.spyOn(evidence, "read");
    const h = harness({ bridge, evidence });
    const session = await h.createSession();
    await pinRun(h, session.session_id);
    const sent = await h.send(session.session_id, "read the pinned run");
    await h.worker.drain();
    await h.messages.retry(USER_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    await h.worker.drain();
    expect(read).toHaveBeenCalledTimes(1);
    const events = await h.activity(session.session_id);
    expectContractEvents(events);
    const cards = events.filter((event) => event.type === "tool.call.completed")
      .map((event) => (event.type === "tool.call.completed" ? event.payload.card : undefined));
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ source_kind: "FIXTURE", run_id: PINNED_RUN });
    expect(cards[1]).toEqual(cards[0]);
  });
});
