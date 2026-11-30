/**
 * S11-K2 (A: 5.5) · an expired question card.
 *
 * The server closes a card left unanswered for AI_NATIVE_INTERACTION_TTL_MS
 * (status EXPIRED, `interaction.answered` with status EXPIRED on the stream).
 * The card says `Expired · no answer in time` and offers no reply control;
 * a reply that races the expiry gets the typed 409, worded as such.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PortalApiError } from "../../../lib/api";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { Interaction } from "../api/types";
import { ApprovalCard } from "../screens/AnalysisCard";
import { closedReason, EXPIRED_LABEL, InteractionCard } from "../screens/InteractionCard";
import { applyEvent, EMPTY_PROJECTION } from "../state/conversation";
import { affordance, AGENT_TRN, ev, TID } from "./fixtures";

afterEach(cleanup);

const QUESTION: Interaction = {
  schema_version: "ai_native.user_interaction.v1",
  interaction_id: "int_aaaaaaaaaaaaaaaaaaaa",
  task_id: TID,
  turn_id: AGENT_TRN,
  revision: 1,
  context_revision: 1,
  kind: "clarification",
  status: "AWAITING_USER",
  title: "Choose what to check first",
  questions: [{ id: "focus", type: "single_choice", options: [{ id: "gate", label: "Gate timing" }, { id: "entry", label: "Entry timing" }], allow_free_text: false, required: true }],
  effect: "CONTEXT_ONLY",
  answers: null,
  answered_at_utc_ms: null,
  created_at_utc_ms: 1_000,
} as Interaction;

const EXPIRED = { ...QUESTION, status: "EXPIRED", expiry: { reason_code: "INTERACTION_TTL_ELAPSED", expired_at_utc_ms: 86_401_000 } } as unknown as Interaction;

const APPROVAL = {
  ...QUESTION,
  kind: "approval",
  effect: "GRANT_ONE_ANALYSIS",
  title: "Run one more analysis",
  questions: [{ id: "approval", type: "single_choice", options: [{ id: "approve", label: "Approve" }, { id: "deny", label: "Deny" }], allow_free_text: false, required: true }],
  approval: { subject: "ANALYSIS_ALLOWANCE", analysis_kind: "EPISODES", request_summary: "episodes of BTCUSDT 1h",
    estimate: { cpu_ms: 1_200, wall_ms: 2_000, memory_bytes: 1_048_576, output_bytes: 65_536, bars: 96 },
    allowance: { analyses_used: 5, analyses_limit: 5, cpu_ms_used: 300_000, cpu_ms_limit: 300_000 } },
} as unknown as Interaction;

describe("S11-K2 · expired question cards (A: 5.5)", () => {
  it("a clarification card says Expired · no answer in time and offers no reply control", () => {
    render(<InteractionCard interaction={EXPIRED} affordance={affordance({ action_id: "interactions.reply", enabled: false })} onReply={async () => undefined} />);
    expect(closedReason(EXPIRED, {})).toBe(EXPIRED_LABEL);
    expect(EXPIRED_LABEL).toBe("Expired · no answer in time");
    expect(document.querySelector("[data-closed-reason]")?.textContent).toBe("Expired · no answer in time");
    expect(screen.queryByRole("button", { name: /Send answer|Skip/ })).toBeNull();
    for (const option of screen.getAllByRole("radio")) expect(option).toHaveProperty("disabled", true);
    expect(screen.queryByText(/recorded · revision/)).toBeNull();
  });

  it("an expired analysis approval shows the label and no Approve / Deny control (nothing was granted)", () => {
    render(<ApprovalCard interaction={{ ...APPROVAL, status: "EXPIRED", expiry: { reason_code: "INTERACTION_TTL_ELAPSED", expired_at_utc_ms: 2 } } as unknown as Interaction}
      affordance={affordance({ action_id: "interactions.reply" })} onReply={async () => undefined} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull();
    expect(document.querySelector("[data-closed-reason]")?.textContent).toBe("Expired · no answer in time");
    // The open approval still offers both controls (unchanged).
    cleanup();
    render(<ApprovalCard interaction={APPROVAL} affordance={affordance({ action_id: "interactions.reply" })} onReply={async () => undefined} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("the stream's interaction.answered EXPIRED closes the card in the projection; the 409 reads as an expiry", () => {
    const asked = applyEvent(EMPTY_PROJECTION, ev("interaction.requested", { interaction: QUESTION }, 1));
    const closed = applyEvent(asked, ev("interaction.answered", { interaction_id: QUESTION.interaction_id, revision: 1, status: "EXPIRED", answered_at_utc_ms: 86_401_000 }, 2));
    expect(closed.interactions[QUESTION.interaction_id]?.status).toBe("EXPIRED");
    const refusal = toAiNativeRefusal(new PortalApiError("expired", 409, "AI_NATIVE_INTERACTION_EXPIRED", null));
    expect(refusal.message).toContain("expired without an answer");
    expect(refusal.state).toBe("stale");
  });
});
