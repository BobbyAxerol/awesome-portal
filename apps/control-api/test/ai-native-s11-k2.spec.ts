/**
 * S11-K2 (wave 5 audit fixes) · gateway, question cards, review conformance.
 *
 * - A 7.3c (BR-21), as changed by A3 U-R2: the REAL reader now reads the
 *   side-effect-free `readStored`, so `research.read_report` is offered and
 *   answered on REAL readers too (the refusal `REPORT_READ_HAS_SIDE_EFFECT`
 *   is no longer reached); plans compiled before U-R2 without the tool still
 *   materialize; the RAG coverage lists it as a tool again.
 * - A 5.5: a question card left AWAITING_USER for AI_NATIVE_INTERACTION_TTL_MS
 *   expires (typed EXPIRED + reason), its task stops, nothing is granted; the
 *   turn worker's existing tick sweeps and a late reply is a typed 409.
 */

import { describe, expect, it, vi } from "vitest";

import { buildManifest } from "../src/ai-native/context/manifest";
import { fieldRetrieval, inProcessOperations, RAG_GROUP_COVERAGE, RAG_OPERATION_STATES } from "../src/ai-native/context/rag-coverage";
import { AI_NATIVE_REPORT_READER, FixtureReportReader, ResearchReportReader } from "../src/ai-native/context/readers/reports";
import { AI_NATIVE_TOOL_CATALOG, anx01ToolCandidates, toolsForConfig, toolsForMode, toolsForTask } from "../src/ai-native/gateway/policy";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { conformanceHarness } from "../src/ai-native/provider/conformance/harness";
import { ProviderTestAdapter, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { AiNativeInteractionExpiry, interactionTtlMs } from "../src/ai-native/gateway/interaction-expiry";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeErrorCodeSchema, AiNativeEventSchema, AiNativeInteractionAnsweredPayloadSchema, AiNativeInteractionSchema, type AiNativeContextRef } from "../src/ai-native/session.contract";

const RUN = "rrun_0a05000000000000000000000000beef";
const ALL_ON = {
  FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true", FEATURE_AI_NATIVE_AUTHORING: "true",
  FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true",
  FEATURE_AI_NATIVE_CONTEXT_V1: "true",
};

// ---------------------------------------------------------------- script helpers (the conformance scenarios' shapes)

const started = (): ScriptItem => ({ event: "turn.started", payload: {} });
const text = (value: string): ScriptItem => ({ event: "text.delta", payload: { block_index: 0, text: value } });
const tool = (id: string, name: string, args: Record<string, unknown>): ScriptItem => ({
  event: "tool.call.completed", payload: { tool_call_id: id, name, arguments: args, arguments_complete: true },
});
const awaitTools = (ids: string[]): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ids, pending_interaction_id: null, final_usage_receipt_id: null, notices: [] },
});
const end = (): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] },
});

function toolContext(pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN }]): ToolExecutionContext {
  return { contextRevision: 2, manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs: pins }), pinnedRefs: pins,
    actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: 1_790_600_000_000 } as ToolExecutionContext;
}

const executorWith = (reader: unknown) => new AiNativeToolExecutor(null, { get: <T>(token: symbol): T | null => (token === AI_NATIVE_REPORT_READER ? reader as T : null) });

/** One ASK chat whose model calls `research.read_report` on the pinned run, through the real gateway (S7 path, raw test adapter). */
async function reportCallThroughGateway(config: Record<string, string>) {
  const adapter = new ProviderTestAdapter(() => [started(), tool("tc_report_01", "research.read_report", { run_id: RUN }), awaitTools(["tc_report_01"]),
    started(), text("The report was not read."), end()]);
  const h = conformanceHarness({ adapter, provider: false, config });
  const session = await h.createSession("ASK", [{ ref_kind: "RUN", ref: RUN }]);
  const sent = await h.send(session.session_id, "Read the report of the pinned run.");
  await h.worker.drain();
  const view = await h.view();
  const completed = view.events.filter((row) => row.type === "tool.call.completed").map((row) => row.payload);
  return { completed, adapter, attempt: view.attempts[sent.attempt.attempt_id] };
}

describe("S11-K2 · A 7.3c research.read_report, after A3 U-R2 (readStored, BR-21 closed)", () => {
  it("the real gateway lets the call through with the REAL reader bound (no REPORT_READ_HAS_SIDE_EFFECT); FIXTURE as before", async () => {
    const real = await reportCallThroughGateway({ FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false" });
    expect(real.completed[0]?.failure_code).not.toBe("REPORT_READ_HAS_SIDE_EFFECT");
    expect(real.completed[0]?.outcome).not.toBe("DENIED");
    expect(real.attempt?.status).toBe("COMPLETED");
    const fixture = await reportCallThroughGateway({ FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true" });
    expect(fixture.completed[0]?.failure_code).not.toBe("REPORT_READ_HAS_SIDE_EFFECT");
  });

  it("the executor calls the REAL reader's readStored only (never read); the FIXTURE reader still pages", async () => {
    const read = vi.fn(async () => ({ never: true }));
    const readStored = vi.fn(async () => ({ state: "NOT_STORED", run_id: RUN, run_state: "RUNNING", reason_code: "RUN_NOT_TERMINAL",
      build_action: { kind: "AWAIT_RUN_TERMINAL", operation_id: "researchProgressGetV1", may_materialize: false } }));
    const real = new ResearchReportReader({ read, readStored } as never, { isMember: async () => true } as never);
    const page = await executorWith(real).execute("research.read_report", { run_id: RUN }, toolContext());
    expect(read).not.toHaveBeenCalled();
    expect(readStored).toHaveBeenCalledTimes(1);
    expect(page.content).toContain("RUN_NOT_TERMINAL");
    expect(page.content).toContain("researchProgressGetV1");
    const fixturePage = await executorWith(new FixtureReportReader()).execute("research.read_report", { run_id: RUN }, toolContext());
    expect(fixturePage.content.length).toBeGreaterThan(0);
  });

  it("offered catalogs keep it with the REAL reader; the materializer still knows the lists compiled before U-R2 (no research.read_report)", () => {
    const names = (tools: Array<{ name: string }>) => tools.map((entry) => entry.name);
    expect(names(toolsForConfig("ASK", { FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false" }))).toContain("research.read_report");
    expect(names(toolsForConfig("ASK", { FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true" }))).toContain("research.read_report");
    expect(names(toolsForConfig("ASK", {}))).toEqual(names(toolsForMode("ASK")));
    expect(names(toolsForTask("CHAT", "ASK", { ...ALL_ON, FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false" } as never))).toContain("research.read_report");
    expect(AI_NATIVE_TOOL_CATALOG.some((entry) => entry.name === "research.read_report")).toBe(true);
    const production = { FEATURE_AI_NATIVE_ANALYSIS: "false", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false" };
    const withoutReport = (list: string[]) => list.filter((name) => name !== "research.read_report").join(",");
    for (const kind of ["CHAT", "REVIEW"] as const) {
      const candidates = anx01ToolCandidates("BUILD", kind).map(names).map((list) => list.join(","));
      expect(candidates).toContain(names(toolsForConfig("BUILD", production)).join(","));
      expect(candidates).toContain(names(toolsForConfig("BUILD", production, kind)).join(","));
      // A plan stored by a REAL-reader deployment before A3 U-R2 offered the same list without research.read_report.
      expect(candidates).toContain(withoutReport(names(toolsForConfig("BUILD", production))));
      expect(candidates).toContain(withoutReport(names(toolsForConfig("BUILD", production, kind))));
    }
  });

  it("RAG coverage: the report detail operation is read by research.read_report again (no PROTECTED_PRODUCER state)", () => {
    expect(RAG_OPERATION_STATES.researchReportDetailGetV1).toBeUndefined();
    const reports = RAG_GROUP_COVERAGE.find((row) => row.group === "reports_artifacts_metadata")!;
    expect(reports.tools).toContain("research.read_report");
    const read = inProcessOperations(new Set(AI_NATIVE_TOOL_CATALOG.map((entry) => entry.name)));
    expect(read.has("researchReportDetailGetV1")).toBe(true);
    expect(fieldRetrieval({ field_id: "reports.frozen_core", consumer_state: "PUBLISHED", reader_operation: "researchReportDetailGetV1" }, read)).not.toBe("PROTECTED_PRODUCER");
  });
});

// ================================================================ A 5.5 question card timeout

const question = (taskId: string, id = "interaction_focus"): ScriptItem => ({ event: "interaction.requested", payload: {
  schema_version: "ai_native.user_interaction.v1", interaction_id: id, task_id: taskId, revision: 1, kind: "clarification", status: "AWAITING_USER",
  title: "Choose what to check first",
  questions: [{ id: "focus", type: "single_choice", options: [{ id: "gate", label: "Gate timing" }, { id: "entry", label: "Entry timing" }], allow_free_text: false, required: true }],
  effect: "CONTEXT_ONLY" } });
const awaitInteraction = (id = "interaction_focus"): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "AWAITING_INTERACTION", pending_tool_call_ids: [], pending_interaction_id: id, final_usage_receipt_id: null, notices: [] },
});

const TTL = 60_000;

/** A chat whose model asks one question card and waits (the S03 shape), with the card TTL set. */
async function waitingCard(config: Record<string, string | number> = { AI_NATIVE_INTERACTION_TTL_MS: TTL }) {
  const adapter = new ProviderTestAdapter((context) => [started(), text("Which part should I check first?"), question(context.taskId), awaitInteraction(),
    started(), text("never reached after an expiry"), end()]);
  const h = conformanceHarness({ adapter, provider: false, config });
  const session = await h.createSession();
  const sent = await h.send(session.session_id, "Is the gate late?");
  await h.worker.drain();
  const card = (await h.view()).interactions.find((row) => row.status === "AWAITING_USER")!;
  return { adapter, h, session, sent, card };
}

/** The conformance harness clock is the deterministic step clock (5 ms per read); its `t` moves time forward. */
const stepClock = (h: { clock: unknown }) => h.clock as { t: number };

const replyTo = (h: Awaited<ReturnType<typeof waitingCard>>["h"], card: { interaction_id: string; revision: number }) =>
  h.messages.reply(h.actor, card.interaction_id, { revision: card.revision, answers: [{ question_id: "focus", option_ids: ["gate"], free_text: null }], skipped: false,
    idempotency_key: h.key("reply") }).then(() => null, (error: unknown) => error);

describe("S11-K2 · A 5.5 question cards expire after AI_NATIVE_INTERACTION_TTL_MS", () => {
  it("a reply past the TTL expires the card in its own unit and is refused 409 AI_NATIVE_INTERACTION_EXPIRED; no answer, no grant, the task stops", async () => {
    const { adapter, h, session, sent, card } = await waitingCard();
    expect((await h.view()).tasks[sent.task.task_id]?.state).toBe("WAITING_INPUT");
    stepClock(h).t += TTL;
    const refused = await replyTo(h, card);
    expect(refused).toMatchObject({ code: "AI_NATIVE_INTERACTION_EXPIRED", status: 409 });
    const view = await h.view();
    expect(view.interactions.find((row) => row.interaction_id === card.interaction_id)).toMatchObject({ status: "EXPIRED" });
    expect(view.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "INTERACTION_EXPIRED" });
    expect(view.attempts[sent.attempt.attempt_id]).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect(adapter.submittedInteractions).toHaveLength(0);
    expect([view.approvals.length, view.commands.length]).toEqual([0, 0]);
    const checkpoint = view.checkpoints.filter((row) => row.kind === "INTERACTION").at(-1);
    expect(checkpoint?.payload).toMatchObject({ interaction_id: card.interaction_id, phase: "EXPIRED", effect: "NONE", ttl_ms: TTL });
    // The existing vocabulary, in one append: the card closed, the model turn cancelled by policy, the task moved, the snapshot invalidated.
    const tail = (await h.activity(session.session_id)).slice(-4);
    expect(tail.map((event) => event.type)).toEqual(["interaction.answered", "turn.cancelled", "task.state_changed", "snapshot.invalidated"]);
    expect(tail[0]!.payload).toMatchObject({ interaction_id: card.interaction_id, status: "EXPIRED" });
    expect(tail[1]!.payload).toMatchObject({ requested_by: "POLICY", quantbt_effect: "NONE_MODEL_TURN_ONLY" });
    expect(tail[2]!.payload).toMatchObject({ from: "WAITING_INPUT", to: "STOPPED", reason_code: "INTERACTION_EXPIRED" });
    expect(tail[3]!.payload).toMatchObject({ reason_code: "INTERACTION_CHANGED" });
    for (const event of tail) expect(AiNativeEventSchema.safeParse(event).success, event.type).toBe(true);
    // The public card is EXPIRED with its typed reason; a second reply is the same typed refusal and writes nothing.
    const snapshot = (await h.sessions.snapshot(h.actor, session.session_id, null)).body;
    expect(snapshot.counts.interactions_awaiting).toBe(0);
    expect(snapshot.available_actions.find((action) => action.action_id === "interactions.reply")?.enabled).toBe(false);
    const events = (await h.view()).events.length;
    expect(await replyTo(h, card)).toMatchObject({ code: "AI_NATIVE_INTERACTION_EXPIRED", status: 409 });
    expect((await h.view()).events.length).toBe(events);
  });

  it("before the TTL the reply is the S7 reply (CONTEXT_ONLY, the turn continues); TTL 0 never expires", async () => {
    const early = await waitingCard();
    stepClock(early.h).t += TTL - 1_000;
    expect(await replyTo(early.h, early.card)).toBeNull();
    await early.h.worker.drain();
    expect((await early.h.view()).tasks[early.sent.task.task_id]?.state).toBe("COMPLETED");
    const never = await waitingCard({ AI_NATIVE_INTERACTION_TTL_MS: 0 });
    stepClock(never.h).t += 40 * 86_400_000;
    expect(await replyTo(never.h, never.card)).toBeNull();
  });

  it("the turn worker's existing tick sweeps expired cards (no listener of its own): typed state, published events, the provider turn released", async () => {
    const { h, session, sent, card } = await waitingCard();
    const published: string[] = [];
    h.fanout.subscribe(session.session_id, (event) => { published.push(event.type); });
    const released: string[] = [];
    const expiry = new AiNativeInteractionExpiry(h.store, h.fanout, { FEATURE_AI_NATIVE: "true", AI_NATIVE_INTERACTION_TTL_MS: TTL },
      { releaseExpired: async (attemptId) => { released.push(attemptId); } });
    const worker = new AiNativeTurnWorker(h.store, h.gateway, h.clock, { FEATURE_AI_NATIVE: "true" }, expiry);
    await worker.drain();
    expect((await h.view()).interactions.find((row) => row.interaction_id === card.interaction_id)?.status).toBe("AWAITING_USER");
    stepClock(h).t += TTL;
    await worker.drain();
    const view = await h.view();
    expect(view.interactions.find((row) => row.interaction_id === card.interaction_id)?.status).toBe("EXPIRED");
    expect(view.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "INTERACTION_EXPIRED" });
    expect(released).toEqual([sent.attempt.attempt_id]);
    expect(published).toEqual(["interaction.answered", "turn.cancelled", "task.state_changed", "snapshot.invalidated"]);
    expect(await expiry.sweep(stepClock(h).t + TTL)).toBe(0);
    // Flag off: nothing is read or written.
    const off = new AiNativeInteractionExpiry({ withSystem: () => { throw new Error("no store access while off"); } } as never, h.fanout,
      { FEATURE_AI_NATIVE: "false", AI_NATIVE_INTERACTION_TTL_MS: TTL });
    expect(await off.sweep(stepClock(h).t + 10 * TTL)).toBe(0);
  });

  it("an analysis approval card that expires grants nothing: the task stops, no attempt is touched, no GRANT checkpoint", async () => {
    const { h, sent, card } = await waitingCard();
    // The S3 approval shape: a server-authored APPROVAL card on a completed attempt, the task WAITING_INPUT.
    h.store.state.interactions[card.interaction_id]!.kind = "APPROVAL";
    h.store.state.attempts[sent.attempt.attempt_id]!.status = "COMPLETED";
    const expiry = new AiNativeInteractionExpiry(h.store, h.fanout, { FEATURE_AI_NATIVE: "true", AI_NATIVE_INTERACTION_TTL_MS: TTL });
    expect(await expiry.sweep(stepClock(h).t + TTL)).toBe(1);
    const view = await h.view();
    expect(view.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "INTERACTION_EXPIRED" });
    expect(view.attempts[sent.attempt.attempt_id]?.status).toBe("COMPLETED");
    expect(view.checkpoints.some((row) => (row.payload as { effect?: string }).effect === "GRANT_ONE_ANALYSIS")).toBe(false);
    expect(view.events.filter((row) => row.type === "turn.cancelled")).toHaveLength(0);
  });

  it("contract: EXPIRED carries its typed expiry (and only EXPIRED does); interaction.answered admits EXPIRED; the 409 code is declared", () => {
    const base = { schema_version: "ai_native.user_interaction.v1", interaction_id: "int_aaaaaaaaaaaaaaaaaaaa", task_id: "tsk_aaaaaaaaaaaaaaaaaaaa",
      turn_id: "trn_aaaaaaaaaaaaaaaaaaaa", revision: 1, context_revision: 1, kind: "clarification", title: "Pick", effect: "CONTEXT_ONLY", answers: null,
      answered_at_utc_ms: null, created_at_utc_ms: 1,
      questions: [{ id: "q", type: "single_choice", options: [{ id: "a", label: "A" }], allow_free_text: false, required: true }] };
    const expiry = { reason_code: "INTERACTION_TTL_ELAPSED", expired_at_utc_ms: 2 };
    expect(AiNativeInteractionSchema.safeParse({ ...base, status: "EXPIRED", expiry }).success).toBe(true);
    expect(AiNativeInteractionSchema.safeParse({ ...base, status: "EXPIRED" }).success).toBe(false);
    expect(AiNativeInteractionSchema.safeParse({ ...base, status: "AWAITING_USER", expiry }).success).toBe(false);
    expect(AiNativeInteractionAnsweredPayloadSchema.safeParse({ interaction_id: base.interaction_id, revision: 1, status: "EXPIRED", answered_at_utc_ms: 2 }).success).toBe(true);
    expect(AiNativeErrorCodeSchema.options).toContain("AI_NATIVE_INTERACTION_EXPIRED");
    expect(interactionTtlMs({ AI_NATIVE_INTERACTION_TTL_MS: 86_400_000 })).toBe(86_400_000);
    expect(interactionTtlMs({})).toBe(0);
  });
});
