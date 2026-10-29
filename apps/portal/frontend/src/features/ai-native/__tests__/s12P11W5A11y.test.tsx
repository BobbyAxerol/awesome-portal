/**
 * S12-P11 w5 · accessibility defects found by the real-browser lane (QE-T047)
 * on the cell, fixed in the AI Native FE (UI_FIXTURE lane, jsdom):
 *
 *  - the conversation is one text node to assistive tech (walk-through #21):
 *    each turn message is its own named `article`;
 *  - 06 research memory `new entry`: the entry textarea had no accessible name
 *    (one `<label>` wrapped the select and the textarea; only the select got it).
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { AiNativeProfileCore } from "../api/types";
import { CorePanel } from "../screens/ProfileRecords";
import { TurnMessage } from "../screens/StartResearch";
import type { ConversationTurn } from "../state/conversation";

afterEach(cleanup);

function turn(role: ConversationTurn["role"], key: string, text: string, atUtcMs: number): ConversationTurn {
  return {
    key,
    role,
    turnId: `trn_${key}`,
    taskId: null,
    attemptId: null,
    attemptIndex: 1,
    clientMessageId: null,
    text,
    status: "COMPLETED",
    atUtcMs,
    failure: null,
    stepIndex: 0,
    continuation: false,
    order: 1,
  };
}

describe("S12-P11 w5 · conversation messages are separate items (walk-through #21)", () => {
  it("each turn message is an article named by who wrote it, so the history is not one text node", () => {
    render(
      <div>
        <TurnMessage turn={turn("USER", "u1", "first question", Date.UTC(2026, 9, 29, 8, 18))} runtimeLabel="TEST_ADAPTER" />
        <TurnMessage turn={turn("AGENT", "a1", "scripted answer", Date.UTC(2026, 9, 29, 8, 19))} runtimeLabel="TEST_ADAPTER" />
      </div>,
    );
    expect(screen.getAllByRole("article")).toHaveLength(2);
    const mine = screen.getByRole("article", { name: /^you/ });
    const reply = screen.getByRole("article", { name: /^agent/ });
    expect(within(mine).getByText("first question")).toBeTruthy();
    expect(within(reply).getByText("scripted answer")).toBeTruthy();
  });
});

describe("S12-P11 w5 · 06 research memory: every control is named", () => {
  it("the new-entry select and its textarea each have an accessible name", () => {
    const core = { core_revision: null, revision_seq: null, core_idea: null, invariants: [], approved_by: null, approved_at_utc_ms: null, drafts: [], absence: "NOT_RECORDED" } as unknown as AiNativeProfileCore;
    const writes = { accept: async () => null, createCoreEntry: async () => null, approveCore: async () => null };
    render(<CorePanel core={core} approveAffordance={null} writes={writes} />);
    expect(screen.getByRole("combobox", { name: "new entry" })).toBeTruthy();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "core idea text" })).toBeTruthy();
  });
});
