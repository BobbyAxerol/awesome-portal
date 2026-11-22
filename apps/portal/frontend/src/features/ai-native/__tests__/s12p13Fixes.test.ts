/**
 * S12-P13 · 02 dock at 1280 × 800 and the Save reason right after a create (walk-through finding of P12/P13).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { ActionAffordance, AiNativeEvent } from "../api/types";
import { snapshotBehind } from "../screens/WritePathA";
import { applyActivityItem, callKeyOf, EMPTY_PROJECTION } from "../state/conversation";
import { LOCAL_DISABLED_REASON } from "../state/disabledReason";
import { evidenceCard, toolCompletedWithCard } from "./fixtures";

const css = readFileSync(join(__dirname, "..", "aiNative.css"), "utf8");

function affordance(enabled: boolean, reason_code: string): ActionAffordance {
  return { action_id: "drafts.save_revision", target_ref: null, enabled, reason_code } as unknown as ActionAffordance;
}

describe("S12-P13 Save reason while the snapshot is behind the new draft", () => {
  it("reads a pending line, not 'no draft yet', when the draft is on screen", () => {
    expect(snapshotBehind(affordance(false, "AI_NATIVE_REASON_NO_DRAFT"), "dr_aaaaaaaaaaaaaaaaaaaa")).toBe(LOCAL_DISABLED_REASON.snapshotBehind);
  });
  it("keeps the server's reason when there is no draft, another reason, or the action is enabled", () => {
    expect(snapshotBehind(affordance(false, "AI_NATIVE_REASON_NO_DRAFT"), null)).toBeNull();
    expect(snapshotBehind(affordance(false, "AI_NATIVE_REASON_PERMISSION"), "dr_aaaaaaaaaaaaaaaaaaaa")).toBeNull();
    expect(snapshotBehind(affordance(true, "AI_NATIVE_REASON_NONE"), "dr_aaaaaaaaaaaaaaaaaaaa")).toBeNull();
    expect(snapshotBehind(null, "dr_aaaaaaaaaaaaaaaaaaaa")).toBeNull();
  });
});

describe("S12-P13 02 dock rule for the shortest approved viewport", () => {
  it("gives the dock 220 px at 800 px tall while the source editor is open, and keeps Save's reason beside it", () => {
    expect(css).toMatch(/\.an-root \.an-dock:has\(\[data-path-a-dock\]\) \{\s*max-height: clamp\(220px, calc\(100vh - 580px\), 300px\);/);
    expect(css).toMatch(/\.an-src-bar \.an-action > \.an-reason \{\s*flex-basis: auto;/);
  });
  it("leaves the F7-21 dock rule of the other screens as it was", () => {
    expect(css).toMatch(/max-height: clamp\(160px, calc\(100vh - 640px\), 300px\);/);
  });
});

describe("S12-P13 one card per tool call per task", () => {
  const inTask = (event: AiNativeEvent, taskId: string) => ({ ...event, task_id: taskId }) as AiNativeEvent;

  it("draws a second read of a later task even when the call id repeats (scripted per-step ids)", () => {
    const first = inTask(toolCompletedWithCard(5, evidenceCard({ read_at_utc_ms: 1 })), "tsk_a");
    const second = inTask(toolCompletedWithCard(9, evidenceCard({ read_at_utc_ms: 2 })), "tsk_b");
    const state = [first, second].reduce(applyActivityItem, EMPTY_PROJECTION);
    expect(state.evidence.map((entry) => [entry.key, entry.card.read_at_utc_ms])).toEqual([
      ["evidence:tsk_a/tc_read_evidence_1", 1],
      ["evidence:tsk_b/tc_read_evidence_1", 2],
    ]);
  });

  it("still draws one card when the same task publishes the same call twice", () => {
    const once = inTask(toolCompletedWithCard(5), "tsk_a");
    const again = inTask(toolCompletedWithCard(6), "tsk_a");
    expect([once, again].reduce(applyActivityItem, EMPTY_PROJECTION).evidence).toHaveLength(1);
  });

  it("keeps the bare call id for an event without a task", () => {
    expect(callKeyOf(null, "tc_1")).toBe("tc_1");
    expect(callKeyOf("tsk_a", "tc_1")).toBe("tsk_a/tc_1");
  });
});
