/**
 * S12-P23 (QF-GW-38): the library scenarios that close the conformance kit's gaps on the cell's adapter, driven in process through the real
 * gateway and stores: S09 (a replaying cut on each side of a tool call), S13 (a scenario that states from its own pull whether the compaction
 * block arrived), S14 (AUTH_REVOKED with RECONNECT_CONNECTION, and a revoke inside a held stream). Each reads what the server stored.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { bootP3Cell, eventsOf, p3Actor, type P3Actor, type P3Cell } from "./ai-native-s12-p3.harness";

const WS = "ws_s12p23";
const A = p3Actor("s12p23a", WS);
const B = p3Actor("s12p23b", WS);
const cells: P3Cell[] = [];
async function boot(): Promise<P3Cell> {
  const cell = await bootP3Cell({ actors: [A, B] });
  cells.push(cell);
  return cell;
}
afterEach(async () => {
  while (cells.length > 0) await cells.pop()!.close();
});

type Receipt = { attempt: { attempt_id: string; turn_id: string }; task: { task_id: string } };

async function draftSession(cell: P3Cell, actor: P3Actor) {
  const session = await cell.openSession(actor, "BUILD");
  const draft = await cell.draft(actor, session);
  await cell.pin(actor, session, [{ ref_kind: "DRAFT", ref: draft.draftId }]);
  return { session, draft };
}

async function build(cell: P3Cell, actor: P3Actor, session: string, text: string) {
  const sent = await cell.send(actor, session, text, { mode: "BUILD", action: "authoring.request" });
  expect(sent.status, sent.body.slice(0, 300)).toBe(202);
  await cell.drain();
  return sent.json<Receipt>();
}

const completed = (cell: P3Cell, attemptId: string) => cell.sessionStore.state.events.filter((row) => row.attempt_id === attemptId && row.type === "tool.call.completed")
  .map((row) => row.payload as { name: string; outcome: string; failure_code: string | null; tool_call_id: string });
const checkpoints = (cell: P3Cell, attemptId: string, kind: string) => cell.sessionStore.state.checkpoints.filter((row) => row.attempt_id === attemptId && row.kind === kind);
const resumes = (cell: P3Cell) => cell.testAdapter!.calls.filter((call) => call === "resumeTurn").length;
const invalidated = (cell: P3Cell, reason: string) => (cell.providerStore as unknown as { state: { invalidations: { reason: string }[] } }).state.invalidations.some((row) => row.reason === reason);
const turnText = (cell: P3Cell, turnId: string) => cell.sessionStore.state.turns[turnId]?.text ?? null;

describe("S12-P23 · the kit's S09 on the adapter the cell binds", () => {
  it("cut_before_tool: one resume, the replayed text is applied once, the tool runs once, one proposal; the model's closing text states the resume it saw", async () => {
    const cell = await boot();
    const { session } = await draftSession(cell, A);
    const receipt = await build(cell, A, session, "scenario:cut_before_tool");
    expect(cell.testAdapter!.selections.at(-1)).toMatchObject({ scenario: "cut_before_tool", via: "DIRECTIVE" });
    expect(resumes(cell)).toBe(1);
    expect(cell.draftsStore.state.proposals).toHaveLength(1);
    expect(completed(cell, receipt.attempt.attempt_id).filter((row) => row.name === "draft.propose_change")).toMatchObject([{ outcome: "SUCCEEDED" }]);
    expect(checkpoints(cell, receipt.attempt.attempt_id, "TOOL_REQUEST").filter((row) => row.tool_call_id === "tc_cut_before_tool_1_0")).toHaveLength(1);
    const text = turnText(cell, receipt.attempt.turn_id) ?? "";
    expect(text.match(/Before the tool\./g)).toHaveLength(1);
    expect(text).toContain("Resumes seen: 1.");
    expect(cell.sessionStore.state.attempts[receipt.attempt.attempt_id]?.status).toBe("COMPLETED");
  });

  it("cut_after_tool: the replayed tool event does not run it again: one resume, one TOOL_RESULT, one proposal", async () => {
    const cell = await boot();
    const { session } = await draftSession(cell, A);
    const receipt = await build(cell, A, session, "scenario:cut_after_tool");
    expect(cell.testAdapter!.selections.at(-1)).toMatchObject({ scenario: "cut_after_tool", via: "DIRECTIVE" });
    expect(resumes(cell)).toBe(1);
    expect(cell.draftsStore.state.proposals).toHaveLength(1);
    expect(checkpoints(cell, receipt.attempt.attempt_id, "TOOL_RESULT").filter((row) => row.tool_call_id === "tc_cut_after_tool_1_0")).toHaveLength(1);
    expect(turnText(cell, receipt.attempt.turn_id)).toContain("Resumes seen: 1.");
    expect(cell.sessionStore.state.attempts[receipt.attempt.attempt_id]?.status).toBe("COMPLETED");
  });
});

describe("S12-P23 · the kit's S13 on the adapter the cell binds", () => {
  it("compaction_probe: states from its own pull that no block arrived, then names the checkpoint the store wrote once the turns were compacted", async () => {
    const cell = await boot();
    const session = await cell.openSession(A);
    const texts: string[] = [];
    for (let index = 0; index < 14; index += 1) {
      const sent = await cell.send(A, session, `scenario:compaction_probe long turn ${index} `.padEnd(4_000, "x"));
      expect(sent.status, sent.body.slice(0, 300)).toBe(202);
      await cell.drain();
      texts.push(turnText(cell, sent.json<Receipt>().attempt.turn_id) ?? "");
    }
    expect(texts[0]).toContain("No compaction block in this pull.");
    const compaction = cell.sessionStore.state.checkpoints.find((row) => row.kind === "COMPACTION");
    expect(compaction).toBeDefined();
    expect(texts.at(-1)).toContain(`Compaction block in this pull: compaction:${compaction!.checkpoint_id}.`);
    const pulled = Number(/Messages pulled: (\d+)\./.exec(texts.at(-1) ?? "")?.[1]);
    expect(pulled, "the compacted turns do not travel as messages").toBeLessThan(2 * texts.length - 1);
  });
});

describe("S12-P23 · the kit's S14 on the adapter the cell binds", () => {
  it("err_auth_revoked: the task fails with RECONNECT_CONNECTION, not retryable; a retry is refused typed; the capability caches are invalidated", async () => {
    const cell = await boot();
    const session = await cell.openSession(A);
    const sent = await cell.send(A, session, "scenario:err_auth_revoked");
    expect(sent.status).toBe(202);
    await cell.drain();
    const receipt = sent.json<Receipt>();
    const failure = eventsOf(await cell.activity(A, session), "turn.failed").at(-1)?.payload as Record<string, unknown>;
    expect(failure).toMatchObject({ code: "AUTH_REVOKED", consumer_action: "RECONNECT_CONNECTION", retryable: false });
    expect(cell.sessionStore.state.tasks[receipt.task.task_id]?.state).toBe("FAILED");
    const retry = await cell.call(A, "POST", `/turns/${receipt.attempt.turn_id}/retry`, { idempotency_key: cell.key("retry") });
    expect([retry.status, retry.json<{ error: { code: string } }>().error.code]).toEqual([409, "AI_NATIVE_TURN_NOT_RETRYABLE"]);
    expect(invalidated(cell, "AUTH_REVOKED")).toBe(true);
  });

  it("revoke_window: the stream holds until a release; a revoke in the hold refuses the next tool, cancels by policy, stores no later text", async () => {
    const cell = await boot();
    const session = await cell.openSession(A);
    const other = await cell.openSession(B);
    const sent = await cell.send(A, session, "scenario:revoke_window key=p23a");
    expect(sent.status, sent.body.slice(0, 300)).toBe(202);
    const receipt = sent.json<Receipt>();
    const running = cell.drain();
    await vi.waitFor(() => expect(cell.testAdapter!.holding()).toEqual(["p23a"]), { timeout: 5_000 });
    expect(completed(cell, receipt.attempt.attempt_id)).toEqual([]);
    await cell.revokeMembership(A);
    const released = await cell.send(B, other, "scenario:release_window key=p23a");
    expect(released.status, released.body.slice(0, 300)).toBe(202);
    await running;
    await cell.drain();
    expect(cell.testAdapter!.holding()).toEqual([]);
    expect(completed(cell, receipt.attempt.attempt_id)).toMatchObject([{ name: "research.read_session_context", outcome: "DENIED", failure_code: "MEMBERSHIP_REVOKED" }]);
    expect(checkpoints(cell, receipt.attempt.attempt_id, "TOOL_REQUEST")).toEqual([]);
    expect(cell.sessionStore.state.attempts[receipt.attempt.attempt_id]).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect(cell.sessionStore.state.tasks[receipt.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "MEMBERSHIP_REVOKED" });
    expect(turnText(cell, receipt.attempt.turn_id) ?? "").not.toContain("never persisted");
    expect(cell.testAdapter!.submittedTools.flat().filter((row) => row.tool_call_id.startsWith("tc_revoke_window"))).toEqual([]);
    expect(invalidated(cell, "MEMBERSHIP_REVOKED")).toBe(true);
    const retry = await cell.call(A, "POST", `/turns/${receipt.attempt.turn_id}/retry`, { idempotency_key: cell.key("retry") });
    expect(retry.status).toBe(404);
  });

  it("a held stream still ends on Stop; a release of a key nobody holds does nothing", async () => {
    const cell = await boot();
    const session = await cell.openSession(A);
    const other = await cell.openSession(B);
    const unheld = await cell.send(B, other, "scenario:release_window key=p23none");
    expect(unheld.status).toBe(202);
    await cell.drain();
    expect(cell.testAdapter!.holding()).toEqual([]);
    const sent = await cell.send(A, session, "scenario:revoke_window key=p23stop");
    const receipt = sent.json<Receipt>();
    const running = cell.drain();
    await vi.waitFor(() => expect(cell.testAdapter!.holding()).toEqual(["p23stop"]), { timeout: 5_000 });
    const stop = await cell.call(A, "POST", `/tasks/${receipt.task.task_id}/control`, { control: "STOP", idempotency_key: cell.key("stop") });
    expect(stop.status, stop.body.slice(0, 300)).toBeLessThan(300);
    await running;
    await cell.drain();
    expect(cell.testAdapter!.holding()).toEqual([]);
    expect(cell.sessionStore.state.tasks[receipt.task.task_id]?.state).toBe("STOPPED");
  });
});

describe("S12-P25 · what the adapter states for the kit's call lists", () => {
  const closingText = (cell: P3Cell, attemptId: string) => cell.sessionStore.state.events.filter((row) => row.attempt_id === attemptId && row.type === "text.delta").map((row) => (row.payload as { text: string }).text).join("");

  it("bridge_probe states one attempt's calls and each submit's time; an attempt it never saw reads none", async () => {
    const cell = await boot();
    const { session } = await draftSession(cell, A);
    const proposed = await build(cell, A, session, "scenario:authoring_propose");
    const probe = await cell.send(A, session, `scenario:bridge_probe attempt=${proposed.attempt.attempt_id}`);
    expect(probe.status, probe.body.slice(0, 300)).toBe(202);
    await cell.drain();
    const line = closingText(cell, probe.json<Receipt>().attempt.attempt_id);
    const notes = cell.testAdapter!.callsOf(proposed.attempt.attempt_id);
    const submits = notes.filter((note) => note.call === "submitToolResults");
    expect(submits).toHaveLength(2);
    expect(line).toContain(`Bridge calls of ${proposed.attempt.attempt_id}: startTurn 1 · streamTurn 3 · submitToolResults 2.`);
    expect(line).toContain(`submitToolResults at ${submits.map((note) => note.at_utc_ms).join(", ")}.`);
    const unseen = await cell.send(A, session, "scenario:bridge_probe attempt=att_unseen");
    await cell.drain();
    expect(closingText(cell, unseen.json<Receipt>().attempt.attempt_id)).toContain("Bridge calls of att_unseen: none.");
  });

  it("usage_cut: the receipt replayed after the resume is not counted again, the partial row keeps null counters, 300 not 600", async () => {
    const cell = await boot();
    const session = await cell.openSession(A, "ASK");
    const sent = await cell.send(A, session, "scenario:usage_cut");
    expect(sent.status, sent.body.slice(0, 300)).toBe(202);
    await cell.drain();
    expect(resumes(cell)).toBe(1);
    const rows = (cell.sessionStore.state as unknown as { usage: { attempt_id: string; availability: string; cache_read_input_tokens: number | null; ordinary_input_tokens: number | null }[] }).usage.filter((row) => row.attempt_id === sent.json<Receipt>().attempt.attempt_id);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ availability: "PARTIAL", cache_read_input_tokens: null });
    expect(rows.at(-1)).toMatchObject({ ordinary_input_tokens: 300 });
  });

  it("question: the closing text states the effect and the revision the model received", async () => {
    const cell = await boot();
    const session = await cell.openSession(A);
    const sent = await cell.send(A, session, "scenario:question");
    await cell.drain();
    const attemptId = sent.json<Receipt>().attempt.attempt_id;
    const asked = eventsOf(await cell.activity(A, session), "interaction.requested").at(-1)!.payload as { interaction: { interaction_id: string; revision: number } };
    const replied = await cell.call(A, "POST", `/interactions/${asked.interaction.interaction_id}/reply`, { revision: asked.interaction.revision,
      answers: [{ question_id: "window", option_ids: ["oos"], free_text: null }], skipped: false, idempotency_key: cell.key("reply") });
    expect(replied.status, replied.body.slice(0, 300)).toBe(200);
    await cell.drain();
    expect(closingText(cell, attemptId)).toContain(`Effect CONTEXT_ONLY, revision ${asked.interaction.revision}.`);
  });
});
