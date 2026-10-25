/**
 * Snapshot → axes / chips / words (01_IA §17.1, §17.5; UXB-T013).
 */
import { describe, expect, it } from "vitest";

import {
  ACTION_REASON_SENTENCES,
  activityRow,
  contextRows,
  countersLine,
  countsLine,
  curatedContextRows,
  headerActivity,
  nextStep,
  reasonText,
  selectedWork,
  snapshotAxisChips,
  START_RESEARCH_AXES,
  TASK_LABELS,
  taskChip,
  taskLabel,
  usageLine,
} from "../state/axes";
import { selectionFromPins, selectionRefsOf } from "../state/WorkspaceStore";
import { ev, session, snapshot } from "./fixtures";

describe("snapshot axes", () => {
  it("gives every one of the nine axes its own chip, never one merged state", () => {
    const chips = snapshotAxisChips(snapshot().axes);
    expect(chips.map((chip) => chip.axis)).toEqual([
      "task",
      "approval",
      "plan",
      "node",
      "run",
      "evidence",
      "review",
      "proposal",
      "draft_validation",
    ]);
    expect(new Set(chips.map((chip) => chip.axis)).size).toBe(9);
  });

  it("shows a null axis as a typed absence, never as 0, - or N/A", () => {
    const chips = snapshotAxisChips(snapshot().axes);
    const byAxis = Object.fromEntries(chips.map((chip) => [chip.axis, chip]));
    expect(byAxis.run.value).toBe("UNBOUND");
    expect(byAxis.plan.value).toBe("NO_PLAN");
    expect(byAxis.node.value).toBe("NO_NODE");
    expect(byAxis.proposal.value).toBe("NO_PROPOSAL");
    for (const chip of chips) {
      expect(chip.value).not.toMatch(/^(0|-|N\/A|—)$/);
    }
    expect(byAxis.evidence).toMatchObject({ value: "UNBOUND", absent: true });
    expect(byAxis.review.value).toBe("NOT_REQUESTED");
    expect(byAxis.draft_validation.value).toBe("NOT_CHECKED");
  });

  it("keeps an unknown task value raw and never maps it to a healthy state (01_IA §16.8)", () => {
    const chip = taskChip("HIBERNATING");
    expect(chip.value).toBe("HIBERNATING · not supported by this client");
    expect(chip.tone).toBe("grey");
  });

  it("shows no plan, node or run axis on 01 (spec 01 §4)", () => {
    expect(START_RESEARCH_AXES).not.toContain("plan");
    expect(START_RESEARCH_AXES).not.toContain("node");
    expect(START_RESEARCH_AXES).not.toContain("run");
  });

  it("says 'none yet' for a session with no task instead of padding a state", () => {
    expect(taskChip(null)).toMatchObject({ value: "none yet", absent: true });
  });
});

describe("activity rows and the header chip (RV45-01)", () => {
  it("repeats the last Activity row in the header chip", () => {
    const rows = [
      activityRow(ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, 1)),
      activityRow(ev("turn.failed", { code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: "The provider did not answer." }, 2)),
    ].filter((row) => row !== null);
    expect(headerActivity(rows, "FAILED").label).toBe("provider unavailable");
  });

  it("never labels the header with an approval or review word on 01", () => {
    const label = headerActivity([], "WAITING_INPUT").label;
    expect(label).toBe("waiting for input");
    expect(label).not.toMatch(/awaiting approval|review ready/);
  });

  it("keeps text deltas and usage out of Activity (they belong to the conversation and Context)", () => {
    expect(activityRow(ev("text.delta", { step_index: 0, block_index: 0, text: "hi" }, 3))).toBeNull();
    expect(activityRow(ev("usage.updated", { usage_id: "u", usage_revision: 1, final: false, availability: "PARTIAL", counters: {} }, 4))).toBeNull();
  });
});

describe("context and usage words", () => {
  it("types all ten manifest components and marks UNBOUND with a reason", () => {
    const rows = contextRows(snapshot().context.manifest);
    expect(rows).toHaveLength(10);
    expect(rows[0]).toMatchObject({ key: "actor", value: "BOUND · signed-in actor", absent: false });
    expect(rows.find((row) => row.key === "data")).toMatchObject({ value: "UNBOUND", absent: true, title: "nothing selected · optional for chat" });
  });

  it("never turns a missing token counter into 0", () => {
    expect(usageLine({ availability: "PARTIAL", input_total_tokens: null, output_tokens: 12 })).toEqual({
      value: "PARTIAL · counters not reported",
      absent: true,
    });
    expect(usageLine(null).value).toBe("UNKNOWN · no receipt yet");
    expect(usageLine({ availability: "REPORTED", input_total_tokens: 2950, output_tokens: 300 }).value).toBe("2950 in · 300 out · REPORTED");
  });

  it("names the selection in the selected-work chip, or says chat is ready", () => {
    expect(selectedWork(null, null)).toBe("selected · nothing · chat ready");
    expect(selectedWork({ datasetId: "crypto-binance-1m", symbol: "BTCUSDT", clock: "1h", range: null }, null)).toBe(
      "selected · crypto-binance-1m · BTCUSDT 1h · data only",
    );
    expect(selectedWork({ datasetId: "crypto-binance-1m", symbol: "BTCUSDT", clock: "1h", range: "3M" }, null)).toBe(
      "selected · crypto-binance-1m · BTCUSDT 1h · range 3M · data only",
    );
  });

  it("pins dataset, symbol, clock and range as context refs (DX-32)", () => {
    expect(selectionRefsOf({ datasetId: "crypto-binance-1m", symbol: "BTCUSDT", clock: "1h", range: "3M" })).toEqual([
      { ref_kind: "DATASET", ref: "crypto-binance-1m" },
      { ref_kind: "SYMBOL", ref: "BTCUSDT" },
      { ref_kind: "CLOCK", ref: "1h" },
      { ref_kind: "RANGE", ref: "3M" },
    ]);
    expect(selectionRefsOf({ datasetId: "crypto-binance-1m", symbol: null, clock: null, range: null })).toEqual([
      { ref_kind: "DATASET", ref: "crypto-binance-1m" },
    ]);
    expect(selectionRefsOf(null)).toEqual([]);
  });

  it("words every closed affordance reason and keeps a newer one raw (DX-31)", () => {
    expect(reasonText("AI_NATIVE_REASON_TASK_BUSY")).toBe("the agent is answering · Stop it or wait for the reply");
    expect(reasonText("AI_NATIVE_REASON_FUTURE")).toBe("AI_NATIVE_REASON_FUTURE · not supported by this client");
    expect(reasonText(null)).toBe("not available");
    // S4-B1 (DX-127): 12 + 9 draft / proposal / validation reasons; S5-B1: + 10 experiment reasons; S6-B1: + 10 batch reasons; S7-B1: + 8 readout / review / memory reasons; S8-B1: + 5 provider / consent reasons.
    expect(Object.keys(ACTION_REASON_SENTENCES)).toHaveLength(54 + 3 + 2); // S11-B4: + NO_SETTLED_TURN, BRANCH_DEPTH_EXCEEDED, SCOPE_ALREADY_RETROSPECTIVE; S11-F2: + NO_EPISODE_ANALYSIS, NOT_COMPARABLE
    // S5-A1
    expect(reasonText("AI_NATIVE_REASON_APPROVAL_EXPIRED")).toContain("APPROVAL_EXPIRED");
    expect(reasonText("AI_NATIVE_REASON_DEPENDENCY_REQUIRED")).toContain("DEPENDENCY_REQUIRED");
    expect(reasonText("AI_NATIVE_REASON_RETRY_NOT_YET")).toBe("retry after TTL · no automatic retry");
    for (const sentence of Object.values(ACTION_REASON_SENTENCES)) expect(sentence).not.toMatch(/\b(PnL|Sharpe|run admitted)\b/);
    // end S5-A1
  });

  // S5-A1
  it("projects the S5 plan / node / run objects verbatim, never as [object Object] (DX-154)", () => {
    const base = snapshot().axes;
    const chips = snapshotAxisChips({
      ...base,
      approval: "VALID",
      plan: { experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", seq: 1, compilation_status: "READY_TO_APPROVE", derived: "CURRENT" },
      node: { node_id: "nod_aaaaaaaaaaaaaaaaaaaa", state: "ADMITTED", command_id: "cmd_aaaaaaaaaaaaaaaaaaaa" },
      run: { run_id: "rrun_0123456789abcdef0123456789abcdef", link_verified: false },
      evidence: "NOT_OBSERVED",
    });
    const byAxis = Object.fromEntries(chips.map((chip) => [chip.axis, chip]));
    expect(byAxis.plan.value).toBe("pl_aaaaaaaaaaaaaaaaaaaa · READY_TO_APPROVE");
    expect(byAxis.node.value).toBe("nod_aaaaaaaaaaaaaaaaaaaa · ADMITTED");
    expect(byAxis.run).toMatchObject({ value: "rrun_0123456789abcdef0123456789abcdef", absent: false });
    expect(byAxis.evidence).toMatchObject({ value: "NOT_OBSERVED", absent: false });
    for (const chip of chips) expect(chip.value).not.toContain("[object");
  });
  // end S5-A1
});

describe("00 Resume rows", () => {
  it("prints the session's own counts verbatim and a next step from its task state", () => {
    const row = session();
    expect(countsLine(row.counts)).toBe("turns 3 · tasks active 1 · questions open 0");
    expect(nextStep(row)).toBe("your turn");
    expect(nextStep(session({ task_state: null }))).toBe("send the first message");
    expect(nextStep(session({ counts: { turns: 1, tasks_active: 1, interactions_awaiting: 1 } }))).toBe("answer the open question");
  });
});

describe("F2 · lowercase Task labels (DX-44), context states (F2-07), curated rows (DX-46), usage (F2-08)", () => {
  const allowed = new Set<string>([...Object.values(TASK_LABELS), "quota limited", "turn timed out", "tool call rejected", "context too large", "capability unsupported", "provider access revoked"]);

  it("labels every Activity row with a lowercase Task word and keeps the raw enum in the title", () => {
    const rows = [
      ev("task.state_changed", { task_id: "t", from: null, to: "RUNNING", reason_code: null }, 1),
      ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, 2),
      ev("turn.completed", { terminal_reason: "END_TURN", pending_interaction_id: null, notices: [] }, 3),
      ev("task.state_changed", { task_id: "t", from: "RUNNING", to: "COMPLETED", reason_code: null }, 4),
      ev("task.state_changed", { task_id: "t", from: "RUNNING", to: "WAITING_INPUT", reason_code: "PROVIDER_UNAVAILABLE" }, 5),
      ev("context.updated", { context_revision: 2, changed_components: ["data"] }, 6),
      ev("turn.cancelled", { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, 7),
    ].map(activityRow);
    expect(rows.map((row) => row?.label)).toEqual(["answering", "fetching context", "done", "done", "waiting for input", "context updated", "waiting for input"]);
    for (const row of rows) {
      expect(allowed.has(row!.label)).toBe(true);
      expect(row!.label).not.toMatch(/[A-Z_]{4,}/);
    }
    expect(rows[0]?.title).toBe("task.state_changed · none → RUNNING");
    expect(rows[4]?.title).toBe("task.state_changed · RUNNING → WAITING_INPUT · PROVIDER_UNAVAILABLE");
    expect(rows[4]?.detail).toBe("provider unavailable · retry available · your input is kept");
    expect(headerActivity(rows.filter((row) => row !== null), "WAITING_INPUT")).toMatchObject({ label: "waiting for input" });
    expect(headerActivity([], "RUNNING")).toEqual({ label: "answering", tone: "teal", title: "task RUNNING" });
    expect(taskLabel("FAILED", "AUTH_REVOKED")).toBe("provider access revoked");
    expect(taskLabel("HIBERNATING")).toBe("HIBERNATING · not supported by this client");
  });

  it("draws STALE and DENIED components with their reason instead of hiding them (F2-07)", () => {
    const manifest = {
      ...snapshot().context.manifest,
      data: { state: "STALE" as const, ref: "crypto-binance-1m", digest: "sha256:aa", summary: "pinned ref changed upstream · pin it again to refresh" },
      evidence: { state: "DENIED" as const, ref: null, digest: "sha256:bb", summary: "a pinned ref is not readable here · nothing was read" },
    };
    const rows = contextRows(manifest);
    expect(rows.find((row) => row.key === "data")).toMatchObject({ state: "STALE", absent: false, value: "STALE · pinned ref changed upstream · pin it again to refresh" });
    expect(rows.find((row) => row.key === "evidence")).toMatchObject({ state: "DENIED", absent: true });
    expect(rows.find((row) => row.key === "evidence")?.title).toContain("unpin it or ask for access");
    const curated = curatedContextRows({ manifest, dataLabel: "crypto-binance-1m · BTCUSDT 1h", chips: ["@chart"], runtimeLabel: "TEST_ADAPTER", hasSession: true });
    expect(curated.find((row) => row.key === "data")).toMatchObject({ state: "STALE" });
    expect(curated.find((row) => row.key === "run")).toMatchObject({ state: "DENIED" });
    expect(selectedWork({ datasetId: "crypto-binance-1m", symbol: "BTCUSDT", clock: "1h", range: null }, manifest)).toBe("selected · crypto-binance-1m · BTCUSDT 1h · data STALE");
  });

  it("puts the hi-fi's curated rows first, in order (DX-46)", () => {
    const rows = curatedContextRows({ manifest: snapshot().context.manifest, dataLabel: null, chips: [], runtimeLabel: null, hasSession: true });
    expect(rows.map((row) => row.key)).toEqual(["brief", "source", "data", "inputs", "run", "chips", "provider", "policy", "level"]);
    expect(rows.find((row) => row.key === "provider")).toMatchObject({ value: "not reported", absent: true });
    for (const row of rows) expect(row.value).not.toMatch(/^(0|-|N\/A)$/);
    const before = curatedContextRows({ manifest: null, dataLabel: "crypto-binance-1m", chips: ["@chart"], runtimeLabel: null, hasSession: false });
    expect(before.find((row) => row.key === "data")?.value).toBe("selected · crypto-binance-1m · sent at the first Send");
  });

  it("prints usage counters as reported and says so when one is missing (F2-08)", () => {
    expect(countersLine({ input_total_tokens: 1200, output_tokens: 85 }, "REPORTED")).toBe("1200 in · 85 out · REPORTED");
    expect(countersLine({ input_total_tokens: null, output_tokens: 3 }, "PARTIAL")).toBe("in not reported · 3 out · PARTIAL");
  });

  it("rebuilds the selection a session already pins, so a reload keeps the card filled", () => {
    expect(selectionFromPins([{ ref_kind: "CLOCK", ref: "1h" }, { ref_kind: "DATASET", ref: "crypto-binance-1m" }, { ref_kind: "RANGE", ref: "3M" }])).toEqual({
      datasetId: "crypto-binance-1m",
      symbol: null,
      clock: "1h",
      range: "3M",
    });
    expect(selectionFromPins([{ ref_kind: "CLOCK", ref: "1h" }])).toBeNull();
    expect(selectionFromPins(null)).toBeNull();
  });
});
