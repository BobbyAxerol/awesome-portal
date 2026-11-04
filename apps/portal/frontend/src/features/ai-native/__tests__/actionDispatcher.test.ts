/**
 * ActionDispatcher: allowlist, disabled affordances refused locally,
 * one command per click, idempotency keys, CAS 409 → conflict (reload), and
 * the context-revision fence (UXB-T009, HF-V1-08, 01-A14).
 */
import { describe, expect, it, vi } from "vitest";

import { PortalApiError } from "../../../lib/api";
import { ACTION_ALLOWLIST, createActionDispatcher } from "../api/actionDispatcher";
import { affordance, AGENT_TRN, SID, TID } from "./fixtures";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeApi() {
  return {
    sendMessage: vi.fn(),
    retryTurn: vi.fn(),
    patchContext: vi.fn(),
    controlTask: vi.fn(),
    replyInteraction: vi.fn(),
  };
}

describe("ActionDispatcher", () => {
  it("allowlists exactly the six ANX-01 action ids, turns.retry included (DX-52)", () => {
    expect([...ACTION_ALLOWLIST].sort()).toEqual(
      ["context.update", "conversation.send", "interactions.reply", "navigation.resolve", "tasks.control", "turns.retry"].sort(),
    );
  });

  it("rejects an action id outside the allowlist without a request", async () => {
    const api = makeApi();
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 });
    const outcome = await dispatcher.dispatch(null, { action_id: "experiments.approve" } as never);
    expect(outcome).toEqual({ kind: "rejected", reason: "NOT_ALLOWLISTED", reasonCode: null });
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses a disabled affordance locally and keeps its reason code", async () => {
    const api = makeApi();
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 });
    const outcome = await dispatcher.dispatch(affordance({ action_id: "tasks.control", enabled: false, reason_code: "AI_NATIVE_REASON_TASK_NOT_RUNNING" }), {
      action_id: "tasks.control",
      taskId: TID,
      control: "STOP",
    });
    expect(outcome).toEqual({ kind: "rejected", reason: "AFFORDANCE_DISABLED", reasonCode: "AI_NATIVE_REASON_TASK_NOT_RUNNING" });
    expect(api.controlTask).not.toHaveBeenCalled();
  });

  it("answers Retry turn through turns.retry with a new attempt of the agent turn, never a re-sent message (DX-30, DX-52)", async () => {
    const api = makeApi();
    api.retryTurn.mockResolvedValue({ replayed: false });
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1, newKey: () => "k-retry-0002" });
    const retry = affordance({ action_id: "turns.retry", target_ref: AGENT_TRN });
    const outcome = await dispatcher.dispatch(retry, { action_id: "turns.retry", turnId: AGENT_TRN });
    expect(outcome).toMatchObject({ kind: "ok", idempotencyKey: "k-retry-0002" });
    expect(api.retryTurn).toHaveBeenCalledWith(AGENT_TRN, { idempotency_key: "k-retry-0002" });
    expect(api.sendMessage).not.toHaveBeenCalled();
    /* The Send affordance no longer licenses a retry. */
    expect(await dispatcher.dispatch(affordance(), { action_id: "turns.retry", turnId: AGENT_TRN })).toEqual({
      kind: "rejected", reason: "ACTION_MISMATCH", reasonCode: null,
    });
  });

  it("refuses Send and Retry locally while the server says the task is busy (DX-37)", async () => {
    const api = makeApi();
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 });
    const busy = affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" });
    expect(await dispatcher.dispatch(busy, { action_id: "conversation.send", sessionId: SID, text: "again", mode: "ASK" })).toEqual({
      kind: "rejected", reason: "AFFORDANCE_DISABLED", reasonCode: "AI_NATIVE_REASON_TASK_BUSY",
    });
    const busyRetry = affordance({ action_id: "turns.retry", target_ref: AGENT_TRN, enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" });
    expect(await dispatcher.dispatch(busyRetry, { action_id: "turns.retry", turnId: AGENT_TRN })).toMatchObject({ kind: "rejected", reason: "AFFORDANCE_DISABLED" });
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.retryTurn).not.toHaveBeenCalled();
  });

  it("locks a double click: one request, the second click is `locked`", async () => {
    const api = makeApi();
    const gate = deferred<unknown>();
    api.sendMessage.mockReturnValue(gate.promise);
    const keys = ["k-client-0001", "k-idem-0001", "k-other-0001"];
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1, newKey: () => keys.shift() as string });
    const input = { action_id: "conversation.send" as const, sessionId: SID, text: "hello", mode: "ASK" as const, clientMessageId: "cm-00000001" };
    const first = dispatcher.dispatch(affordance(), input);
    const second = await dispatcher.dispatch(affordance(), input);
    expect(second).toEqual({ kind: "locked" });
    gate.resolve({ replayed: false });
    const done = await first;
    expect(done.kind).toBe("ok");
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    const [, body] = api.sendMessage.mock.calls[0];
    expect(body).toMatchObject({ client_message_id: "cm-00000001", idempotency_key: "k-client-0001", text: "hello", mode: "ASK", context_revision: 1 });
  });

  it("uses crypto.randomUUID for keys by default", async () => {
    const api = makeApi();
    api.controlTask.mockResolvedValue({ applied: true });
    const spy = vi.spyOn(crypto, "randomUUID");
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 });
    await dispatcher.dispatch(affordance({ action_id: "tasks.control" }), { action_id: "tasks.control", taskId: TID, control: "STOP" });
    expect(spy).toHaveBeenCalled();
    expect(api.controlTask.mock.calls[0][1].idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("turns a 409 REVISION_CONFLICT into a conflict the screen answers with a reload", async () => {
    const api = makeApi();
    api.patchContext.mockRejectedValue(new PortalApiError("expected revision 1, current 2", 409, "AI_NATIVE_REVISION_CONFLICT", "req-1"));
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 });
    const outcome = await dispatcher.dispatch(affordance({ action_id: "context.update", effect_class: "READ_AUTHORIZED" }), {
      action_id: "context.update",
      sessionId: SID,
      pin: [{ ref_kind: "DATASET", ref: "crypto-binance-1m" }],
    });
    expect(outcome.kind).toBe("conflict");
    if (outcome.kind !== "conflict") return;
    expect(outcome.refusal.conflict).toBe("REVISION");
    expect(outcome.refusal.state).toBe("stale");
    /* The fixed sentence, not the server's text. */
    expect(outcome.refusal.message).not.toContain("expected revision");
    expect(api.patchContext.mock.calls[0][1]).toMatchObject({ expected_revision: 1 });
  });

  it("returns a stale-tab reply's 409 SUPERSEDED as a conflict (HF-V1-08)", async () => {
    const api = makeApi();
    api.replyInteraction.mockRejectedValue(new PortalApiError("superseded", 409, "AI_NATIVE_INTERACTION_SUPERSEDED", null));
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 });
    const outcome = await dispatcher.dispatch(affordance({ action_id: "interactions.reply" }), {
      action_id: "interactions.reply",
      interactionId: "int_aaaaaaaaaaaaaaaaaaaa",
      revision: 1,
      skipped: true,
    });
    expect(outcome.kind === "conflict" && outcome.refusal.conflict).toBe("SUPERSEDED");
    expect(api.replyInteraction.mock.calls[0][1]).toMatchObject({ revision: 1, skipped: true });
    expect(api.replyInteraction.mock.calls[0][1].answers).toBeUndefined();
  });

  it("does not apply an answer that arrives after the context revision moved", async () => {
    const api = makeApi();
    let revision = 1;
    api.sendMessage.mockImplementation(async () => {
      revision = 2;
      return { replayed: false };
    });
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => revision });
    const outcome = await dispatcher.dispatch(affordance({ context_revision: 1 }), {
      action_id: "conversation.send",
      sessionId: SID,
      text: "hi",
      mode: "ASK",
    });
    expect(outcome).toMatchObject({ kind: "ok", applied: false });
  });

  it("starts the next action from a context write's answered revision while the snapshot still holds the old one (F52)", async () => {
    const api = makeApi();
    api.patchContext.mockResolvedValueOnce({ context_revision: 2 }).mockResolvedValueOnce({ context_revision: 3 });
    api.sendMessage.mockResolvedValue({ turn_id: "t" });
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 });
    const offered = affordance({ action_id: "context.update", context_revision: 1 });
    const pin = (ref: string) => ({ action_id: "context.update" as const, sessionId: SID, pin: [{ ref_kind: "RUN" as const, ref }] });
    const first = await dispatcher.dispatch(offered, pin("a"));
    const second = await dispatcher.dispatch(offered, pin("b"));
    expect(api.patchContext.mock.calls.map(([, body]) => body.expected_revision)).toEqual([1, 2]);
    expect([first, second].map((outcome) => outcome.kind === "ok" && outcome.applied)).toEqual([true, true]);
    await dispatcher.dispatch(null, { action_id: "conversation.send", sessionId: SID, text: "x", mode: "ASK" });
    expect(api.sendMessage.mock.calls[0]![1].context_revision).toBe(3);
  });

  it("keeps a newer snapshot revision over an older answer, and another session's answer apart (F52)", async () => {
    const api = makeApi();
    api.patchContext.mockResolvedValue({ context_revision: 2 });
    let current = 1;
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => current });
    const update = (sessionId: string) => ({ action_id: "context.update" as const, sessionId, mode: "ASK" as const });
    await dispatcher.dispatch(null, update(SID));
    current = 5;
    await dispatcher.dispatch(null, update(SID));
    current = 1;
    await dispatcher.dispatch(null, update("ses_other"));
    expect(api.patchContext.mock.calls.map(([, body]) => body.expected_revision)).toEqual([1, 5, 1]);
  });

  it("returns the key of a refused write so a retry reuses it", async () => {
    const api = makeApi();
    api.controlTask.mockRejectedValue(new TypeError("Failed to fetch"));
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1, newKey: () => "k-retry-0001" });
    const outcome = await dispatcher.dispatch(affordance({ action_id: "tasks.control" }), { action_id: "tasks.control", taskId: TID, control: "STOP" });
    expect(outcome).toMatchObject({ kind: "refused", idempotencyKey: "k-retry-0001" });
    if (outcome.kind === "refused") expect(outcome.refusal.state).toBe("failed-retryable");
  });

  it("navigates only to allowlisted target keys", async () => {
    const navigate = vi.fn();
    const dispatcher = createActionDispatcher({ api: makeApi(), navigate, currentContextRevision: () => null });
    expect(await dispatcher.dispatch(null, { action_id: "navigation.resolve", targetKey: "ai_native_start", ref: null })).toMatchObject({ kind: "ok" });
    expect(navigate).toHaveBeenCalledWith("/research/quantbt/ai-native/start");
    expect(await dispatcher.dispatch(null, { action_id: "navigation.resolve", targetKey: "https://example.test", ref: null })).toEqual({
      kind: "rejected",
      reason: "TARGET_NOT_ALLOWLISTED",
      reasonCode: null,
    });
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
