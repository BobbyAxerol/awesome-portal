/**
 * Conversation projection: partial text from deltas, idempotent by sequence,
 * failed attempts keep the turn, receipts never show a turn twice; the user
 * turn comes back from `turn.accepted` after a reload (DX-29), agent events
 * carry the agent turn (DX-35), and a retry is attempt 2 of that turn (DX-30).
 */
import { describe, expect, it } from "vitest";

import {
  addLocalUserTurn,
  adoptInteraction,
  adoptReceipt,
  applyActivityItem,
  applyEvent,
  conversationEntries,
  EMPTY_PROJECTION,
  failedTurnText,
  retryTarget,
  type ConversationProjection,
} from "../state/conversation";
import type { AiNativeEvent, TurnReceipt } from "../api/types";
import { AGENT_TRN, ATT, ev, SID, TID, TRN } from "./fixtures";

const ATT2 = "att_bbbbbbbbbbbbbbbbbbbb";
/* Agent events carry the AGENT turn (DX-35). */
const agent = (event: AiNativeEvent, attempt = ATT): AiNativeEvent => ({ ...event, turn_id: AGENT_TRN, attempt_id: attempt }) as AiNativeEvent;
const started = (sequence: number, attempt = ATT) =>
  agent(ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, sequence), attempt);
const delta = (sequence: number, text: string, attempt = ATT) => agent(ev("text.delta", { step_index: 0, block_index: 0, text }, sequence), attempt);
const failed = (sequence: number) =>
  agent(ev("turn.failed", { code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: "The provider did not answer the last turn." }, sequence));
const accepted = (sequence: number, text = "Why does the gate fire late?", clientMessageId = "cm-00000001") =>
  ({
    ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: clientMessageId, text, mode: "ASK", created_at_utc_ms: 1760000000000 }, sequence),
    turn_id: TRN,
    attempt_id: null,
  }) as AiNativeEvent;
const fold = (events: AiNativeEvent[], from: ConversationProjection = EMPTY_PROJECTION) => events.reduce(applyActivityItem, from);

function receipt(): TurnReceipt {
  return {
    schema_version: "ai_native.turn_receipt.v1",
    replayed: false,
    turn: {
      turn_id: TRN,
      task_id: TID,
      session_id: SID,
      role: "USER",
      client_message_id: "cm-00000001",
      text: "Why does the gate fire late?",
      context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa",
      status: "COMPLETED",
      created_at_utc_ms: 1760000000000,
      completed_at_utc_ms: 1760000000000,
    },
    task: {
      task_id: TID,
      session_id: SID,
      kind: "CHAT",
      state: "RUNNING",
      state_reason: null,
      binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] },
      created_at_utc_ms: 1760000000000,
      updated_at_utc_ms: 1760000000000,
      stopped_at_utc_ms: null,
    },
    attempt: {
      attempt_id: ATT,
      turn_id: AGENT_TRN,
      ordinal: 1,
      bridge_version: null,
      status: "PENDING",
      terminal_reason: null,
      prefix_fingerprint: null,
      started_at_utc_ms: null,
      ended_at_utc_ms: null,
    },
  };
}

describe("conversation projection", () => {
  it("builds the agent's partial text from deltas in sequence order", () => {
    let state = applyEvent(EMPTY_PROJECTION, started(1));
    state = applyEvent(state, delta(2, "Read-back "));
    state = applyEvent(state, delta(3, "from the chart only."));
    const agent = state.turns.find((turn) => turn.role === "AGENT");
    expect(agent?.text).toBe("Read-back from the chart only.");
    expect(agent?.status).toBe("STREAMING");
    expect(state.runtimeLabel).toBe("TEST_ADAPTER");
  });

  it("ignores a replayed event so a reconnect never doubles text or rows", () => {
    let state = applyEvent(EMPTY_PROJECTION, started(1));
    state = applyEvent(state, delta(2, "once"));
    const again = applyEvent(state, delta(2, "once"));
    expect(again).toBe(state);
    expect(state.turns.find((turn) => turn.role === "AGENT")?.text).toBe("once");
  });

  it("keeps a failed attempt, its typed failure, and the user's turn for Retry", () => {
    let state = addLocalUserTurn(EMPTY_PROJECTION, "cm-00000001", "Why does the gate fire late?");
    state = adoptReceipt(state, "cm-00000001", receipt());
    state = applyEvent(state, started(1));
    state = applyEvent(state, failed(2));
    expect(state.lastFailure?.payload.code).toBe("PROVIDER_UNAVAILABLE");
    expect(state.turns.find((turn) => turn.role === "AGENT")?.status).toBe("FAILED");
    expect(failedTurnText(state)).toBe("Why does the gate fire late?");
    /* Retry targets the AGENT turn, never the user's. */
    expect(retryTarget(state)).toBe(AGENT_TRN);
    expect(state.activity.at(-1)?.label).toBe("provider unavailable");
  });

  it("shows a turn once when the stream is faster than the 202 receipt", () => {
    let state = addLocalUserTurn(EMPTY_PROJECTION, "cm-00000001", "hello");
    state = applyEvent(state, started(1));
    state = adoptReceipt(state, "cm-00000001", receipt());
    const users = state.turns.filter((turn) => turn.role === "USER");
    expect(users).toHaveLength(1);
    expect(users[0].text).toBe("Why does the gate fire late?");
  });

  it("keeps a user turn whose message is not in this view as a typed absence, without borrowing the agent turn id", () => {
    const state = applyEvent(EMPTY_PROJECTION, started(1));
    const user = state.turns.find((turn) => turn.role === "USER");
    expect(user).toMatchObject({ key: `user-task:${TID}`, text: null, turnId: null, taskId: TID });
    expect(state.turns.find((turn) => turn.role === "AGENT")?.turnId).toBe(AGENT_TRN);
  });

  it("restores the user's text after a reload from turn.accepted (DX-29, DX-35)", () => {
    const state = fold([accepted(1), started(2), delta(3, "Two questions."), agent(ev("turn.completed", { terminal_reason: "END_TURN", pending_interaction_id: null, notices: [] }, 4))]);
    expect(state.turns.map((turn) => [turn.role, turn.turnId, turn.text])).toEqual([
      ["USER", TRN, "Why does the gate fire late?"],
      ["AGENT", AGENT_TRN, "Two questions."],
    ]);
    expect(state.turns[0]).toMatchObject({ taskId: TID, clientMessageId: "cm-00000001", status: "COMPLETED" });
    /* The accepted message is conversation, not an Activity row. */
    expect(state.activity.map((row) => row.sequence)).toEqual([2, 4]);
  });

  it("binds the reader's own local turn when turn.accepted arrives before the receipt", () => {
    let state = addLocalUserTurn(EMPTY_PROJECTION, "cm-00000001", "Why does the gate fire late?");
    state = fold([accepted(1), started(2)], state);
    state = adoptReceipt(state, "cm-00000001", receipt());
    const users = state.turns.filter((turn) => turn.role === "USER");
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ key: `user:${TRN}`, turnId: TRN, text: "Why does the gate fire late?" });
  });

  it("shows a retry as attempt 2 of the same agent turn and clears the failure when it starts (DX-30)", () => {
    let state = fold([accepted(1), started(2), failed(3)]);
    expect(retryTarget(state)).toBe(AGENT_TRN);
    state = fold([
      agent(ev("task.state_changed", { task_id: TID, from: "FAILED", to: "RUNNING", reason_code: "USER_RETRY" }, 4), ATT2),
      started(5, ATT2),
      delta(6, "It fires one bar late.", ATT2),
    ], state);
    expect(state.lastFailure).toBeNull();
    expect(retryTarget(state)).toBeNull();
    const agents = state.turns.filter((turn) => turn.role === "AGENT");
    expect(agents.map((turn) => [turn.turnId, turn.attemptId, turn.attemptIndex, turn.status, turn.text])).toEqual([
      [AGENT_TRN, ATT, 1, "FAILED", null],
      [AGENT_TRN, ATT2, 2, "STREAMING", "It fires one bar late."],
    ]);
    expect(state.turns.filter((turn) => turn.role === "USER")).toHaveLength(1);
  });

  it("keeps an unknown event type as a row without parsing it", () => {
    const state = applyActivityItem(EMPTY_PROJECTION, { ...delta(1, "x"), type: "plan.compiled" } as never);
    expect(state.lastSeq).toBe(1);
    expect(state.activity[0].label).toBe("plan.compiled · not supported by this client");
  });

  it("draws pre-question text, the card at its sequence, then the continuation as its own segment (B1, B2, B3)", () => {
    const interaction = {
      schema_version: "ai_native.user_interaction.v1",
      interaction_id: "int_aaaaaaaaaaaaaaaaaaaa",
      task_id: TID,
      turn_id: AGENT_TRN,
      revision: 1,
      context_revision: 1,
      kind: "clarification",
      status: "AWAITING_USER",
      title: "Chon dieu can kiem truoc",
      questions: [{ id: "q", type: "single_choice", prompt: null, options: [{ id: "gate", label: "Gate timing" }], allow_free_text: false, required: false }],
      effect: "CONTEXT_ONLY",
      answers: null,
      answered_at_utc_ms: null,
      created_at_utc_ms: 1760000003000,
    };
    const continued = (sequence: number) =>
      agent(ev("turn.started", { step_index: 1, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "INTERACTION_RESULT" }, sequence));
    let state = fold([
      accepted(1),
      started(2),
      delta(3, "Can chon dieu can kiem truoc."),
      agent(ev("interaction.requested", { interaction }, 4)),
      agent(ev("turn.completed", { terminal_reason: "AWAITING_INTERACTION", pending_interaction_id: interaction.interaction_id, notices: [] }, 5)),
      agent(ev("interaction.answered", { interaction_id: interaction.interaction_id, revision: 1, status: "ANSWERED", answered_at_utc_ms: 1760000006000 }, 6)),
      continued(7),
    ]);
    /* B3: the continuation streams before its first delta, with the answering status. */
    let entries = conversationEntries(state);
    expect(entries.map((entry) => entry.kind)).toEqual(["turn", "turn", "interaction", "turn"]);
    const last = entries[3];
    expect(last.kind === "turn" && [last.turn.status, last.turn.continuation, last.separated, last.turn.text]).toEqual(["STREAMING", true, true, null]);
    state = fold([agent(ev("text.delta", { step_index: 1, block_index: 0, text: "Se doc evidence." }, 8))], state);
    entries = conversationEntries(state);
    const texts = entries.map((entry) => (entry.kind === "turn" ? entry.turn.text : entry.kind === "interaction" ? `card ${entry.interaction.status}` : entry.kind === "evidence" ? `evidence ${entry.evidence.toolCallId}` : entry.recover));
    /* B2: never glued to the pre-question text; B1: the card keeps its place and its ANSWERED state. */
    expect(texts).toEqual(["Why does the gate fire late?", "Can chon dieu can kiem truoc.", "card ANSWERED", "Se doc evidence."]);
    const segments = state.turns.filter((turn) => turn.role === "AGENT");
    expect(segments.map((turn) => [turn.stepIndex, turn.status, turn.attemptIndex])).toEqual([
      [0, "COMPLETED", 1],
      [1, "STREAMING", 1],
    ]);
    /* The server's copy after a reply carries the recorded answer (B7). */
    const answered = adoptInteraction(state, { ...interaction, status: "ANSWERED", answers: [{ question_id: "q", option_ids: ["gate"], free_text: null }] } as never);
    expect(answered.interactions[interaction.interaction_id].answers).toEqual([{ question_id: "q", option_ids: ["gate"], free_text: null }]);
  });

  it("reuses a step that produced no text when a tool round continues it", () => {
    const state = fold([
      accepted(1),
      started(2),
      agent(ev("tool.call.requested", { tool_call_id: "tc", name: "research.read_session_context", effect_class: "READ_AUTHORIZED", arguments_complete: true, checkpoint_id: "chk_aaaaaaaaaaaaaaaaaaaa", summary: "Read the session context" }, 3)),
      agent(ev("turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_interaction_id: null, notices: [] }, 4)),
      agent(ev("turn.started", { step_index: 1, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "TOOL_RESULTS" }, 5)),
      agent(ev("text.delta", { step_index: 1, block_index: 0, text: "The gate is one bar late." }, 6)),
    ]);
    const agents = state.turns.filter((turn) => turn.role === "AGENT");
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ text: "The gate is one bar late.", stepIndex: 1, continuation: false });
  });

  it("offers Retry after a stopped turn of the latest task, not after a superseded one (DX-39)", () => {
    const cancelled = (sequence: number) => agent(ev("turn.cancelled", { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, sequence));
    const state = fold([accepted(1), started(2), delta(3, "thinking"), cancelled(4)]);
    expect(state.lastCancelled).toMatchObject({ turnId: AGENT_TRN, attemptId: ATT });
    expect(retryTarget(state)).toBe(AGENT_TRN);
    expect(conversationEntries(state).at(-1)).toMatchObject({ kind: "recover", recover: "STOPPED" });
    expect(state.activity.at(-1)).toMatchObject({ label: "waiting for input" });
    expect(state.activity.at(-1)?.detail).toContain("stopped by you");
    /* A newer message: the old task's stop arriving late offers nothing. */
    const newer = {
      ...ev("turn.accepted", { turn_id: "trn_cccccccccccccccccccc", task_id: "tsk_cccccccccccccccccccc", client_message_id: "cm-second-0002", text: "next", mode: "ASK", created_at_utc_ms: 1 }, 1),
      turn_id: "trn_cccccccccccccccccccc",
      task_id: "tsk_cccccccccccccccccccc",
      attempt_id: null,
    } as AiNativeEvent;
    const late = fold([accepted(1), started(2), { ...newer, sequence: 3 } as AiNativeEvent, cancelled(4)]);
    expect(late.lastCancelled).toBeNull();
    expect(retryTarget(late)).toBeNull();
  });
});
