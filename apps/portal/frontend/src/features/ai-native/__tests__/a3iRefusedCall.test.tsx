/**
 * S12-A3I (owner's A→Z demo on the cell, 2026-11-03) · a tool call the gateway
 * refused is drawn with the reply that talks about it. The scripted
 * `review_submit` sent as a chat turn closed with "Review submitted" while
 * `reviews.submit` came back DENIED TOOL_NOT_IN_TASK_KIND (the tool is offered
 * in a REVIEW task only, in Ask and Build alike): the words are the model's,
 * the outcome is the server's, and the screen shows both (UI_FIXTURE lane:
 * events built in memory; nothing here is a real-lane receipt).
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { AiNativeEvent } from "../api/types";
import { CALL_REMEDY, refusedCallLine, TurnMessage } from "../screens/StartResearch";
import { applyActivityItem, EMPTY_PROJECTION, type ConversationProjection } from "../state/conversation";
import { AGENT_TRN, ATT, ev } from "./fixtures";

const agent = (event: AiNativeEvent): AiNativeEvent => ({ ...event, turn_id: AGENT_TRN, attempt_id: ATT }) as AiNativeEvent;
const started = (sequence: number, step = 0) =>
  agent(ev("turn.started", { step_index: step, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, sequence));
const delta = (sequence: number, text: string, step = 0) => agent(ev("text.delta", { step_index: step, block_index: 0, text }, sequence));
const completed = (sequence: number, outcome: string, failure_code: string | null, summary: string | null, id = "tc_review_01") =>
  agent(ev("tool.call.completed", { tool_call_id: id, name: "reviews.submit", outcome, operation_receipt_ref: null, truncated: false, failure_code, summary }, sequence));
const fold = (events: AiNativeEvent[]): ConversationProjection => events.reduce(applyActivityItem, EMPTY_PROJECTION);
const DENIED_WORDS = "This tool is not offered in this kind of task; nothing was dispatched.";

afterEach(cleanup);

describe("S12-A3I · a refused tool call is drawn with the reply (2c)", () => {
  it("DENIED reviews.submit then a closing 'Review submitted' text: the turn carries the refusal once, with the server's code and words", () => {
    const projection = fold([started(1), completed(2, "DENIED", "TOOL_NOT_IN_TASK_KIND", DENIED_WORDS), completed(2, "DENIED", "TOOL_NOT_IN_TASK_KIND", DENIED_WORDS), started(3, 1), delta(4, "Review submitted; you decide what to keep.", 1)]);
    const agents = projection.turns.filter((turn) => turn.role === "AGENT");
    const refused = agents.flatMap((turn) => turn.refusedCalls ?? []);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ name: "reviews.submit", outcome: "DENIED", failureCode: "TOOL_NOT_IN_TASK_KIND", summary: DENIED_WORDS });
    const turn = agents.find((item) => (item.refusedCalls ?? []).length > 0)!;
    render(<TurnMessage turn={turn} runtimeLabel="TEST_ADAPTER" />);
    const line = document.querySelector('[data-refused-call="reviews.submit"]')?.textContent ?? "";
    expect(line).toBe(refusedCallLine(refused[0]!));
    expect(line).toContain("DENIED TOOL_NOT_IN_TASK_KIND · not done");
    expect(line).toContain(DENIED_WORDS);
  });

  it("a SUCCEEDED call draws no refusal line", () => {
    const projection = fold([started(1), completed(2, "SUCCEEDED", null, "submitted"), delta(3, "Review submitted.")]);
    expect(projection.turns.flatMap((turn) => turn.refusedCalls ?? [])).toHaveLength(0);
    const turn = projection.turns.find((item) => item.role === "AGENT")!;
    render(<TurnMessage turn={turn} runtimeLabel="TEST_ADAPTER" />);
    expect(document.querySelector("[data-refused-call]")).toBeNull();
  });

  // S12-A3I (A3 §13.2): the two codes the walk-through met with no remedy.
  it("TOOL_REF_NOT_PINNED and AI_NATIVE_NOT_READABLE say what to do, without naming anything the reader cannot see", () => {
    const pin = refusedCallLine({ key: "t/1", name: "research.read_evidence", outcome: "DENIED", failureCode: "TOOL_REF_NOT_PINNED", summary: "Pin the run in Context before reading its evidence." });
    expect(pin).toContain(`next · ${CALL_REMEDY.TOOL_REF_NOT_PINNED}`);
    const unreadable = refusedCallLine({ key: "t/2", name: "research.read_alpha", outcome: "FAILED", failureCode: "AI_NATIVE_NOT_READABLE", summary: null });
    expect(unreadable).toBe(`research.read_alpha · FAILED AI_NATIVE_NOT_READABLE · not done · next · ${CALL_REMEDY.AI_NATIVE_NOT_READABLE} · the reply's words do not change this`);
    expect(CALL_REMEDY.AI_NATIVE_NOT_READABLE).not.toMatch(/exists|owner|another user/);
    const kind = refusedCallLine({ key: "t/3", name: "reviews.submit", outcome: "DENIED", failureCode: "TOOL_NOT_IN_TASK_KIND", summary: null });
    expect(kind).toContain("Request review on 05");
  });
});
