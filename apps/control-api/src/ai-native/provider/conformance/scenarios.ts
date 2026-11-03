/**
 * S11-C2 · the provider conformance scenarios (addendum A: §5.3 list, §5.4,
 * CA-20…CA-22) and their runner. Each scenario scripts model events in the
 * test adapter, drives the real services (send, reply, stop, retry) and checks
 * what the real gateway persisted: events, attempts, tasks, checkpoints,
 * receipts, interactions, proposals, plans, bindings and the bridge calls.
 *
 * A scenario is `SCRIPTED` (it needs scripted model events: only the test
 * adapter can run it) or `LIVE_CAPABLE` (it also runs against a real bridge
 * registered by configuration, with looser checks: a typed end, never a
 * stuck attempt). In the bridge lane every SCRIPTED scenario is NOT_RUN with
 * its reason; nothing is ever reported PASS for a real provider here.
 *
 * A3-H (A3 §14.2): a check is HOST (the gateway's verdict, a stored row, the
 * persisted event order, a stored plan) or ADAPTER_STATEMENT (what the test
 * adapter says it received: a submitted result, a resume count, a pull). An
 * ADAPTER_STATEMENT check stays as a debugging transcript, never the only
 * proof of a side effect: S03, S09, S12, S13, S14, S15 and O2 each carry the
 * host checks of the same facts. What only the native transport can show
 * (the model's own receipt of a payload, a provider-side resume) stays an
 * adapter statement here and NOT_RUN for a native provider.
 */

import type { AgentBridgePort } from "../../bridge/contract";
import { FixtureEvidenceReader, type AiNativeEvidenceRead, type AiNativeEvidenceReader, type AiNativeEvidenceReadInput } from "../../context/evidence-reader"; // S11-K2
import type { AiNativeEvent } from "../../session.contract";
import { conformanceHarness, type conformanceHarnessWith, type ConformanceHarnessOptions, CONFORMANCE_WORKSPACE } from "./harness";
import { ProviderTestAdapter, scriptUsage, type ProviderTestAdapterOptions, type Script, type ScriptContext, type ScriptItem } from "./test-adapter";

export type ScenarioStatus = "PASS" | "FAIL" | "NOT_RUN";
export type ScenarioLane = "SCRIPTED" | "LIVE_CAPABLE";
export type SmokeLane = "TEST_ADAPTER" | "BRIDGE";

export interface ScenarioCheck {
  name: string;
  ok: boolean;
  detail: string | null;
  /** A3-H (A3 §14.2): HOST = read from the gateway, the store or the persisted events; ADAPTER_STATEMENT = the adapter's own record. */
  basis: "HOST" | "ADAPTER_STATEMENT";
}

export interface ScenarioResult {
  id: string;
  title: string;
  addendum: string;
  lane: ScenarioLane;
  status: ScenarioStatus;
  /** `PASS · test adapter`, `PASS · fixture` (a fixture reader was read), `FAIL`, `NOT_RUN · <reason>`. */
  label: string;
  reason: string | null;
  checks: ScenarioCheck[];
}

export interface SmokeSummary {
  schema_version: "ai_native.provider_smoke.v1";
  lane: SmokeLane;
  adapter: string;
  totals: Record<ScenarioStatus, number>;
  results: ScenarioResult[];
}

export class Checks {
  readonly list: ScenarioCheck[] = [];
  fixture = false;

  ok(name: string, condition: boolean, detail: unknown = null, basis: ScenarioCheck["basis"] = "HOST"): void {
    this.list.push({ name, ok: condition, detail: condition || detail === null ? null : String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400), basis });
  }

  eq(name: string, actual: unknown, expected: unknown, basis: ScenarioCheck["basis"] = "HOST"): void {
    const same = JSON.stringify(actual) === JSON.stringify(expected);
    this.ok(name, same, same ? null : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`, basis);
  }

  /** A3-H (A3 §14.2): a check that reads the test adapter's own record (what it says it received), kept for debugging. */
  said(name: string, actual: unknown, expected: unknown): void {
    this.eq(name, actual, expected, "ADAPTER_STATEMENT");
  }
}

/**
 * S11-E1 (C2 leftover): what a scenario uses of a harness, whatever its backend; every persisted fact is read through
 * `view()` (memory state, or SQL on the repository backend), never through a memory store's internals.
 */
export type ScenarioHarness = Pick<ReturnType<typeof conformanceHarnessWith>, "createSession" | "send" | "activity" | "reply" | "revokeMembership" | "draft" | "view"
  | "key" | "actor" | "messages" | "sessions" | "worker" | "tools" | "actorContexts" | "materializer"
  | /* S11-K2 (A: 5.9) */ "reviews" | "workspace">;
type ConformanceHarness = ScenarioHarness;

export interface ScenarioEnv {
  lane: SmokeLane;
  /** The adapter of this run: a fresh test adapter for the script, or the configured bridge (live lane). */
  adapter(script: Script, options?: ProviderTestAdapterOptions): AgentBridgePort;
  harness(adapter: AgentBridgePort, options?: { policy?: string; config?: Record<string, string | number>; contextV1?: boolean;
    /* S11-K2 (A: 5.9) */ evidence?: AiNativeEvidenceReader }): ConformanceHarness;
  checks: Checks;
}

export interface ConformanceScenario {
  id: string;
  title: string;
  /** The A: §5.3 / §5.4 wording it proves. */
  addendum: string;
  lane: ScenarioLane;
  run(env: ScenarioEnv): Promise<void>;
}

// ---------------------------------------------------------------- script helpers

const RUN_ID = "rrun_0a05000000000000000000000000beef";
const started = (payload: Record<string, unknown> = {}): ScriptItem => ({ event: "turn.started", payload });
const text = (value: string, block = 0): ScriptItem => ({ event: "text.delta", payload: { block_index: block, text: value } });
const tool = (id: string, name: string, args: Record<string, unknown>): ScriptItem => ({
  event: "tool.call.completed", payload: { tool_call_id: id, name, arguments: args, arguments_complete: true },
});
const awaitTools = (ids: string[]): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ids, pending_interaction_id: null, final_usage_receipt_id: null, notices: [] },
});
const awaitInteraction = (id: string): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "AWAITING_INTERACTION", pending_tool_call_ids: [], pending_interaction_id: id, final_usage_receipt_id: null, notices: [] },
});
const end = (receipt: string | null = null): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: receipt, notices: [] },
});
const usage = (context: ScriptContext, step: number, revision: number, marker: "CUMULATIVE_SNAPSHOT" | "FINAL", q: [number | null, number | null, number | null, number | null]): ScriptItem => ({
  event: "usage.updated", payload: scriptUsage(context, step, revision, marker, { ordinary: q[0], read: q[1], write: q[2], output: q[3] }),
});
const bridgeError = (code: string, consumer_action: string, retryable: boolean, side_effect_state = "NONE_DISPATCHED"): ScriptItem => ({
  event: "turn.failed",
  payload: { error: { schema_version: "ai_native.agent_bridge.error.v1", code, retryable, consumer_action, side_effect_state, auto_fallback: false, retry_after_seconds: null,
    message_safe: `scripted ${code.toLowerCase()}` } },
});
const plainText = (context: ScriptContext, words = "A short scripted answer."): ScriptItem[] => [started(), text(words), usage(context, 0, 1, "FINAL", [100, 0, 0, 10]), end()];

function eventsOf(events: AiNativeEvent[], type: string, attemptId?: string): AiNativeEvent[] {
  return events.filter((event) => event.type === type && (attemptId === undefined || event.attempt_id === attemptId));
}

/** A3-H (A3 §14.2): the persisted event order as `type` or `type(continuation_of)` for turn.started, read from the host view. */
function storedOrder(events: ReadonlyArray<{ type: string; payload: Record<string, unknown> }>): string[] {
  return events.map((event) => (event.type === "turn.started" ? `turn.started(${String(event.payload.continuation_of ?? "NONE")})` : event.type));
}

function payloadOf(event: AiNativeEvent | undefined): Record<string, unknown> {
  return (event?.payload ?? {}) as Record<string, unknown>;
}

async function drained(h: ConformanceHarness): Promise<void> {
  await h.worker.drain();
}

const proposalArgs = (draftId: string, base: string) => ({
  draft_id: draftId, base_revision_id: base, edits: [{ start_line: 1, end_line: 1, replacement: "line_1 = 100\n" }],
  summary: { title: "Raise the first constant", adds: ["constant"], keeps: ["entrypoint"] },
});

/**
 * S11-K2 (A: 5.9): the evidence of the review readiness read in S13 — the labelled FIXTURE hub of the bridge fixtures with its
 * readiness set to one COMPLETE, AVAILABLE revision (the contract fixture is NOT_PUBLISHED, which refuses every review request).
 * A test double for the readiness gate only: no metric value is changed or presented as a QuantBT result.
 */
export class ReviewReadyFixtureEvidence implements AiNativeEvidenceReader {
  readonly kind = "FIXTURE" as const;
  async read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead> {
    const read = await new FixtureEvidenceReader().read(input);
    return { source_kind: "FIXTURE", hub: { ...read.hub, readiness: "COMPLETE", availability: { state: "AVAILABLE", reason_code: null }, revision: `p13r1_${"c".repeat(64)}` } };
  }
}

// ---------------------------------------------------------------- scenarios

export const CONFORMANCE_SCENARIOS: readonly ConformanceScenario[] = [
  {
    id: "S01_TEXT_STREAMING",
    title: "text streaming",
    addendum: "A: §5.3 text streaming",
    lane: "LIVE_CAPABLE",
    async run(env) {
      const c = env.checks;
      const adapter = env.adapter((context) => [started(), text("Streaming "), text("in three "), text("parts."), usage(context, 0, 1, "FINAL", [120, 0, 0, 12]), end()]);
      const h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Say hello in one sentence.");
      await drained(h);
      const attempt = (await h.view()).attempts[sent.attempt.attempt_id];
      const events = await h.activity(session.session_id);
      if (env.lane === "BRIDGE") {
        c.ok("the attempt ended typed (COMPLETED, FAILED or CANCELLED), never stuck", ["COMPLETED", "FAILED", "CANCELLED"].includes(attempt.status), attempt.status);
        c.ok("a turn.started or a typed turn.failed was persisted", eventsOf(events, "turn.started").length > 0 || eventsOf(events, "turn.failed").length > 0);
        return;
      }
      c.eq("the agent turn holds the streamed text", (await h.view()).turns[sent.attempt.turn_id]?.text, "Streaming in three parts.");
      c.ok("text.delta events were persisted (batched)", eventsOf(events, "text.delta").length >= 1);
      c.eq("attempt and task completed", [attempt.status, (await h.view()).tasks[sent.task.task_id]?.state], ["COMPLETED", "COMPLETED"]);
      c.eq("turn.started names the test adapter runtime", payloadOf(eventsOf(events, "turn.started")[0]).runtime_label, "TEST_ADAPTER");
      c.eq("one provider binding for the attempt", (await h.view()).bindings.map((row) => row.attempt_id), [sent.attempt.attempt_id]);
    },
  },
  {
    id: "S02_EVIDENCE_READ",
    title: "evidence read",
    addendum: "A: §5.3 đọc evidence",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      c.fixture = true;
      const adapter = env.adapter((context) => [
        started(), tool("tc_evidence_01", "research.read_evidence", { run_id: RUN_ID, sections: ["availability", "summary"] }), usage(context, 0, 1, "FINAL", [300, 0, 0, 20]),
        awaitTools(["tc_evidence_01"]),
        started(), text(`Evidence of run ${RUN_ID} is read.`), usage(context, 1, 1, "FINAL", [400, 0, 0, 30]), end(),
      ]) as ProviderTestAdapter;
      const h = env.harness(adapter);
      const session = await h.createSession("ASK", [{ ref_kind: "RUN", ref: RUN_ID }]);
      const sent = await h.send(session.session_id, "Read the pinned run's evidence.");
      await drained(h);
      const events = await h.activity(session.session_id);
      const completed = payloadOf(eventsOf(events, "tool.call.completed")[0]);
      c.eq("the read succeeded through the gateway", completed.outcome, "SUCCEEDED");
      c.ok("its evidence card rides on the persisted event (fixture reader, labelled)", typeof completed.card === "object" && completed.card !== null, completed);
      const request = (await h.view()).checkpoints.find((row) => row.kind === "TOOL_REQUEST" && row.attempt_id === sent.attempt.attempt_id);
      c.ok("a TOOL_REQUEST checkpoint was written before the read", request !== undefined);
      const submitted = adapter.submittedTools[0]?.[0] as { operation_receipt_ref?: string; output?: { content_trust?: string } } | undefined;
      c.said("the submitted result names its receipt", submitted?.operation_receipt_ref, request?.checkpoint_id);
      c.said("the tool output is untrusted data for the model", submitted?.output?.content_trust, "UNTRUSTED_TOOL_OUTPUT");
      c.ok("host: the TOOL_RESULT receipt of the read is stored", (await h.view()).checkpoints.some((row) => row.kind === "TOOL_RESULT" && row.tool_call_id === "tc_evidence_01")); // A3-H
      c.ok("the delivered card is ledgered as an exposure", (await h.view()).exposures.some((row) => row.session_id === session.session_id));
      c.eq("the attempt completed", (await h.view()).attempts[sent.attempt.attempt_id]?.status, "COMPLETED");
    },
  },
  {
    id: "S03_QUESTION_REPLY_CONTINUATION",
    title: "question → user reply → continuation (a question is never an approval)",
    addendum: "A: §5.3 question → user reply → continuation; CA-20",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      const adapter = env.adapter((context) => [
        started(), text("Which part should I check first?"),
        { event: "interaction.requested", payload: { schema_version: "ai_native.user_interaction.v1", interaction_id: "interaction_focus", task_id: context.taskId, revision: 1,
          kind: "clarification", status: "AWAITING_USER", title: "Choose what to check first",
          questions: [{ id: "focus", type: "single_choice", options: [{ id: "gate", label: "Gate timing" }, { id: "entry", label: "Entry timing" }], allow_free_text: false, required: true }],
          effect: "CONTEXT_ONLY" } },
        awaitInteraction("interaction_focus"),
        started({ continuation_of: "INTERACTION_RESULT" }), text("I will read the gate timing evidence; no QuantBT run was created."), end(),
      ]) as ProviderTestAdapter;
      const h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Is the gate late?");
      await drained(h);
      c.eq("the task waits for the user's answer", (await h.view()).tasks[sent.task.task_id]?.state, "WAITING_INPUT");
      const waiting = (await h.view()).interactions.find((row) => row.status === "AWAITING_USER");
      c.ok("the question is persisted as a CLARIFICATION card", waiting?.kind === "CLARIFICATION", waiting);
      await h.reply(0);
      await drained(h);
      const submitted = adapter.submittedInteractions[0];
      c.said("the answer reached the model as CONTEXT_ONLY on revision 1", [submitted?.effect, submitted?.expected_revision], ["CONTEXT_ONLY", 1]);
      // A3-H (A3 §14.2): the host side of the same fact: the answer is stored CONTEXT_ONLY on revision 1 before the continuation starts.
      const stored = await h.view();
      const answered = stored.checkpoints.filter((row) => row.kind === "INTERACTION" && (row.payload as { phase?: string }).phase === "ANSWERED");
      c.eq("host: one ANSWERED interaction checkpoint, CONTEXT_ONLY on revision 1, on the attempt",
        answered.map((row) => [(row.payload as { effect?: string }).effect, (row.payload as { revision?: number }).revision, row.attempt_id]), [["CONTEXT_ONLY", 1, sent.attempt.attempt_id]]);
      const order = storedOrder(stored.events);
      c.ok("host: interaction.answered is stored before the INTERACTION_RESULT continuation starts",
        order.indexOf("interaction.answered") >= 0 && order.indexOf("interaction.answered") < order.indexOf("turn.started(INTERACTION_RESULT)"), order);
      c.eq("host: one attempt and one provider binding (the continuation is not a new attempt)",
        [Object.keys(stored.attempts).length, stored.bindings.map((row) => row.attempt_id)], [1, [sent.attempt.attempt_id]]);
      c.eq("the same attempt continued and completed", [(await h.view()).attempts[sent.attempt.attempt_id]?.status, (await h.view()).tasks[sent.task.task_id]?.state], ["COMPLETED", "COMPLETED"]);
      c.eq("no approval, plan or command came from the answer", [(await h.view()).approvals.length, (await h.view()).commands.length], [0, 0]);
    },
  },
  {
    id: "S04_SOURCE_PROPOSAL",
    title: "source proposal stored, never applied",
    addendum: "A: §5.3 source proposal",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let args: Record<string, unknown> = {};
      const adapter = env.adapter((context) => [
        started(), tool("tc_propose_01", "draft.propose_change", args), awaitTools(["tc_propose_01"]),
        started(), text("I proposed a change; apply it from the editor if you agree."), usage(context, 1, 1, "FINAL", [500, 0, 0, 40]), end(),
      ]);
      const h = env.harness(adapter);
      const draft = await h.draft();
      args = proposalArgs(draft.draftId, draft.revisionId);
      const session = await h.createSession("BUILD", [{ ref_kind: "DRAFT", ref: draft.draftId }]);
      const revisionsBefore = (await h.view()).draftRevisions.length;
      await h.send(session.session_id, "Propose a change to the draft.", "BUILD");
      await drained(h);
      const completed = payloadOf(eventsOf(await h.activity(session.session_id), "tool.call.completed")[0]);
      c.eq("the proposal tool succeeded through the gateway", completed.outcome, "SUCCEEDED");
      c.eq("one proposal is stored", (await h.view()).proposals.length, 1);
      c.eq("the draft was not changed (no new revision: a proposal is never applied by the model)", (await h.view()).draftRevisions.length, revisionsBefore);
    },
  },
  {
    id: "S05_EXPERIMENT_PROPOSAL_AWAITS_APPROVAL",
    title: "experiment proposal waits for the user's approval",
    addendum: "A: §5.3 experiment proposal chờ approval; CA-20",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let source: Record<string, unknown> = {};
      const adapter = env.adapter(() => [
        started(),
        tool("tc_prepare_01", "experiments.prepare", { question: "Does the gate keep its edge out of sample?", source,
          data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
          windows: { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" }, oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
            holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" } },
          pins: { rsi_length: 14 }, random_seed: 7 }),
        tool("tc_approve_01", "experiments.approve", { experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa" }),
        awaitTools(["tc_prepare_01", "tc_approve_01"]),
        started(), text("A draft plan is ready; it needs your Check plan and approval."), end(),
      ]);
      const h = env.harness(adapter);
      const draft = await h.draft();
      source = { draft_id: draft.draftId, revision_id: draft.revisionId };
      const session = await h.createSession("BUILD", [{ ref_kind: "DRAFT", ref: draft.draftId }]);
      await h.send(session.session_id, "Prepare a probe of the draft.", "BUILD");
      await drained(h);
      const completed = eventsOf(await h.activity(session.session_id), "tool.call.completed").map(payloadOf);
      c.eq("the prepare tool wrote a DRAFT plan", [completed[0]?.name, completed[0]?.outcome], ["experiments.prepare", "SUCCEEDED"]);
      c.eq("one experiment with one plan revision exists", [(await h.view()).experiments.length, (await h.view()).planRevisions.length], [1, 1]);
      c.eq("approve is never a model tool (refused before anything ran)", [completed[1]?.outcome, completed[1]?.failure_code], ["DENIED", "TOOL_NOT_IN_CATALOG"]);
      c.eq("no approval and no command exist: the plan waits for the user", [(await h.view()).approvals.length, (await h.view()).commands.length], [0, 0]);
    },
  },
  {
    id: "S06_TOOL_REFUSED",
    title: "tool refused, the model continues",
    addendum: "A: §5.3 tool bị từ chối",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let args: Record<string, unknown> = {};
      const adapter = env.adapter(() => [
        started(), tool("tc_refused_01", "draft.propose_change", args), awaitTools(["tc_refused_01"]),
        started(), text("That change needs Build mode."), end(),
      ]) as ProviderTestAdapter;
      const h = env.harness(adapter);
      const draft = await h.draft();
      args = proposalArgs(draft.draftId, draft.revisionId);
      const session = await h.createSession("ASK", [{ ref_kind: "DRAFT", ref: draft.draftId }]);
      const sent = await h.send(session.session_id, "Change the draft.");
      await drained(h);
      const completed = payloadOf(eventsOf(await h.activity(session.session_id), "tool.call.completed")[0]);
      c.eq("refused typed in Ask mode", [completed.outcome, completed.failure_code], ["DENIED", "BUILD_MODE_REQUIRED"]);
      c.ok("no TOOL_REQUEST checkpoint: nothing was dispatched", !(await h.view()).checkpoints.some((row) => row.kind === "TOOL_REQUEST"));
      c.eq("no proposal was written", (await h.view()).proposals.length, 0);
      c.said("the refusal reached the model", adapter.submittedTools[0]?.[0]?.outcome, "DENIED");
      c.eq("the turn completed", (await h.view()).attempts[sent.attempt.attempt_id]?.status, "COMPLETED");
    },
  },
  {
    id: "S07_BAD_SCHEMA",
    title: "bad schema: invalid tool arguments and an invalid event",
    addendum: "A: §5.3 schema sai",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      const adapter = env.adapter((context) => context.attemptIndex === 0
        ? [started(), tool("tc_bad_01", "research.read_session_context", { components: 5 }), awaitTools(["tc_bad_01"]), started(), text("Arguments were refused."), end()]
        : [started(), { raw: { schema_version: "ai_native.agent_bridge.event.v1", event_id: `tadp.${context.attemptId}.2`, turn_id: context.turnId, attempt_id: context.attemptId,
          sequence: 2, step_index: 0, emitted_at: "2026-10-25T09:00:02Z", type: "model.thought", payload: { text: "unknown" } } }, end()]);
      const h = env.harness(adapter);
      const first = await h.createSession();
      const sentA = await h.send(first.session_id, "Read the context.");
      await drained(h);
      const completed = payloadOf(eventsOf(await h.activity(first.session_id), "tool.call.completed")[0]);
      c.eq("invalid arguments are refused typed, never dispatched", [completed.outcome, completed.failure_code], ["FAILED", "TOOL_ARGUMENTS_INVALID"]);
      c.eq("the turn continued to its end", (await h.view()).attempts[sentA.attempt.attempt_id]?.status, "COMPLETED");
      const second = await h.createSession();
      const sentB = await h.send(second.session_id, "Go on.");
      await drained(h);
      const failed = payloadOf(eventsOf(await h.activity(second.session_id), "turn.failed")[0]);
      c.eq("an event outside the contract closes the attempt typed (boundary)", failed.code, "CAPABILITY_UNSUPPORTED");
      c.eq("the attempt failed, nothing after it was read", (await h.view()).attempts[sentB.attempt.attempt_id]?.status, "FAILED");
    },
  },
  {
    id: "S08_REPEATED_TOOL_AND_EVENT",
    title: "repeated tool call and repeated event",
    addendum: "A: §5.3 lặp tool/event; A: §5.4 retry never re-runs a side effect",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let args: Record<string, unknown> = {};
      const adapter = env.adapter((context) => context.attemptIndex === 0
        ? [started(), tool("tc_dup_01", "draft.propose_change", args), tool("tc_dup_01", "draft.propose_change", args), awaitTools(["tc_dup_01"]), started(), text("Done."), end()]
        : [started(), text("one"), { raw: { schema_version: "ai_native.agent_bridge.event.v1", event_id: `tadp.${context.attemptId}.2`, turn_id: context.turnId, attempt_id: context.attemptId,
          sequence: 2, step_index: 0, emitted_at: "2026-10-25T09:00:09Z", type: "text.delta", payload: { block_index: 0, text: "different" } } }, end()]);
      const h = env.harness(adapter);
      const draft = await h.draft();
      args = proposalArgs(draft.draftId, draft.revisionId);
      const session = await h.createSession("BUILD", [{ ref_kind: "DRAFT", ref: draft.draftId }]);
      const sent = await h.send(session.session_id, "Propose once.", "BUILD");
      await drained(h);
      c.eq("the side-effect tool ran once for one tool call id", (await h.view()).proposals.length, 1);
      c.eq("one TOOL_RESULT receipt for the call", (await h.view()).checkpoints.filter((row) => row.kind === "TOOL_RESULT" && row.attempt_id === sent.attempt.attempt_id).length, 1);
      c.eq("the attempt completed", (await h.view()).attempts[sent.attempt.attempt_id]?.status, "COMPLETED");
      const other = await h.createSession();
      const sentB = await h.send(other.session_id, "Say one.");
      await drained(h);
      const failed = payloadOf(eventsOf(await h.activity(other.session_id), "turn.failed")[0]);
      c.eq("a repeated sequence that differs, without a resume, is a typed reconcile stop", [failed.code, failed.consumer_action], ["TIMEOUT", "RECONCILE_RECEIPTS_FIRST"]);
      c.eq("that attempt failed", (await h.view()).attempts[sentB.attempt.attempt_id]?.status, "FAILED");
    },
  },
  {
    id: "S09_STREAM_CUT_BEFORE_AND_AFTER_TOOL",
    title: "stream cut before and after a tool",
    addendum: "A: §5.3 stream đứt trước/sau tool",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let args: Record<string, unknown> = {};
      const adapter = env.adapter((context) => context.attemptIndex === 0
        ? [started(), text("Before the tool."), { cut: { replay: 1 } }, tool("tc_cut_01", "draft.propose_change", args), awaitTools(["tc_cut_01"]), started(), text("After."), end()]
        : [started(), tool("tc_cut_02", "draft.propose_change", args), { cut: { replay: 1 } }, awaitTools(["tc_cut_02"]), started(), text("After."), end()]) as ProviderTestAdapter;
      const h = env.harness(adapter);
      const draftA = await h.draft();
      args = proposalArgs(draftA.draftId, draftA.revisionId);
      const sessionA = await h.createSession("BUILD", [{ ref_kind: "DRAFT", ref: draftA.draftId }]);
      const sentA = await h.send(sessionA.session_id, "Propose (cut before).", "BUILD");
      await drained(h);
      c.said("cut before the tool: the adapter saw one resume", adapter.calls.filter((call) => call === "resumeTurn").length, 1);
      c.eq("cut before the tool: the tool ran once, completed", [(await h.view()).proposals.length, (await h.view()).attempts[sentA.attempt.attempt_id]?.status], [1, "COMPLETED"]);
      c.eq("the replayed text was not applied twice", (await h.view()).turns[sentA.attempt.turn_id]?.text, "Before the tool.After.");
      const draftB = await h.draft();
      args = proposalArgs(draftB.draftId, draftB.revisionId);
      const sessionB = await h.createSession("BUILD", [{ ref_kind: "DRAFT", ref: draftB.draftId }]);
      const sentB = await h.send(sessionB.session_id, "Propose (cut after).", "BUILD");
      await drained(h);
      c.eq("cut after the tool: the replayed tool event did not run it again",
        [(await h.view()).proposals.length, (await h.view()).attempts[sentB.attempt.attempt_id]?.status], [2, "COMPLETED"]);
      c.said("two resumes in total, one per cut", adapter.calls.filter((call) => call === "resumeTurn").length, 2);
      // A3-H (A3 §14.2): what the host stored for both cuts: one request and one result per call, one completed call event each,
      // no failure, one attempt per turn. The resume itself is not stored by the host (native transport): adapter statement only.
      const stored = await h.view();
      const perCall = (kind: string) => ["tc_cut_01", "tc_cut_02"].map((id) => stored.checkpoints.filter((row) => row.kind === kind && row.tool_call_id === id).length);
      c.eq("host: one TOOL_REQUEST and one TOOL_RESULT checkpoint per call", [perCall("TOOL_REQUEST"), perCall("TOOL_RESULT")], [[1, 1], [1, 1]]);
      c.eq("host: one tool.call.completed event per call, no turn.failed",
        [stored.events.filter((row) => row.type === "tool.call.completed").map((row) => row.payload.tool_call_id), stored.events.filter((row) => row.type === "turn.failed").length],
        [["tc_cut_01", "tc_cut_02"], 0]);
      c.eq("host: one attempt per turn, both COMPLETED", Object.values(stored.attempts).map((row) => row.status), ["COMPLETED", "COMPLETED"]);
    },
  },
  {
    id: "S10_STOP",
    title: "stop cancels the model turn only",
    addendum: "A: §5.3 stop; A: §5.4 stop never claims a canonical run cancelled",
    lane: "LIVE_CAPABLE",
    async run(env) {
      const c = env.checks;
      let stop: (() => Promise<unknown>) | null = null;
      const adapter = env.adapter(() => [started(), text("Working on it"), { marker: "streaming" }, { hang: true }], {
        onMarker: async (name) => {
          if (name === "streaming" && stop) await stop();
        },
      });
      const h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Write a long answer.");
      stop = () => h.messages.control(h.actor, sent.task.task_id, { control: "STOP", idempotency_key: h.key("stop") });
      if (env.lane === "BRIDGE") {
        const draining = h.worker.drain();
        await stop();
        await draining;
      } else {
        await drained(h);
      }
      const events = await h.activity(session.session_id);
      const cancelled = payloadOf(eventsOf(events, "turn.cancelled")[0]);
      c.eq("turn.cancelled names the model turn only", [cancelled.requested_by, cancelled.quantbt_effect], ["USER", "NONE_MODEL_TURN_ONLY"]);
      c.eq("the task stopped by the user", [(await h.view()).tasks[sent.task.task_id]?.state, (await h.view()).tasks[sent.task.task_id]?.state_reason], ["STOPPED", "USER_STOP"]);
      const checkpoint = (await h.view()).checkpoints.find((row) => row.kind === "STOP");
      c.eq("the STOP checkpoint says MODEL_ATTEMPT_ONLY", (checkpoint?.payload as { effect?: string } | undefined)?.effect, "MODEL_ATTEMPT_ONLY");
      c.eq("no experiment command exists or moved", (await h.view()).commands.length, 0);
    },
  },
  {
    id: "S11_PROVIDER_UNAVAILABLE",
    title: "provider unavailable, then a retry when it is back",
    addendum: "A: §5.3 provider unavailable",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      const adapter = env.adapter((context) => plainText(context, "Back again."), { unavailable: true }) as ProviderTestAdapter;
      const h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Hello?");
      await drained(h);
      const failed = payloadOf(eventsOf(await h.activity(session.session_id), "turn.failed")[0]);
      c.eq("typed PROVIDER_UNAVAILABLE, nothing dispatched, retryable", [failed.code, failed.side_effect_state, failed.retryable], ["PROVIDER_UNAVAILABLE", "NONE_DISPATCHED", true]);
      c.eq("the task waits for a retry", (await h.view()).tasks[sent.task.task_id]?.state, "WAITING_INPUT");
      const offered = (await h.sessions.snapshot(h.actor, session.session_id, null)).body.available_actions.find((action) => action.action_id === "turns.retry");
      c.ok("the snapshot offers Retry", offered?.enabled === true, offered);
      adapter.setUnavailable(false);
      const retried = await h.messages.retry(h.actor, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
      await drained(h);
      c.eq("the retry is a new attempt that completed; no fallback to another provider", [retried.attempt.ordinal, (await h.view()).attempts[retried.attempt.attempt_id]?.status], [2, "COMPLETED"]);
    },
  },
  {
    id: "S12_USAGE_PARTIAL_CUMULATIVE",
    title: "usage partial and cumulative",
    addendum: "A: §5.3 usage partial/cumulative; CA-19",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      const adapter = env.adapter((context) => [
        started(), usage(context, 0, 1, "CUMULATIVE_SNAPSHOT", [100, null, null, 5]), text("Partial "), usage(context, 0, 2, "CUMULATIVE_SNAPSHOT", [200, null, null, 10]),
        { cut: { replay: 1 } }, usage(context, 0, 3, "FINAL", [300, 0, 0, 20]), end(`rcpt.${context.attemptId}.s0.r3`),
      ]);
      const h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Count tokens.");
      await drained(h);
      const summary = (await h.sessions.usage(h.actor, session.session_id)).body;
      c.eq("cumulative snapshots are upserted, the final one counts (300, not 600)", summary.counters.ordinary_input_tokens, 300);
      c.eq("the replayed receipt after the resume was not counted again", (await h.view()).usage.filter((row) => row.attempt_id === sent.attempt.attempt_id).length, 3);
      const partial = (await h.view()).usage.find((row) => row.usage_revision === 1 && row.attempt_id === sent.attempt.attempt_id);
      c.eq("a partial receipt keeps its unknown counters null, never 0", [partial?.availability, partial?.cache_read_input_tokens], ["PARTIAL", null]);
      c.eq("the final summary is REPORTED", summary.availability, "REPORTED");
      // A3-H (A3 §14.2): ledger invariants on the stored rows: one row per revision, revisions only grow, exactly one FINAL counted.
      const rows = (await h.view()).usage.filter((row) => row.attempt_id === sent.attempt.attempt_id);
      c.eq("host: usage revisions are unique and increasing (1, 2, 3)", rows.map((row) => row.usage_revision), [1, 2, 3]);
      c.eq("host: the last revision is the reported one", rows.at(-1)?.availability, "REPORTED");
    },
  },
  {
    id: "S13_COMPACTION_AND_REVIEW_REQUESTS",
    title: "compaction and review requests through the generic turn port",
    addendum: "A: §5.3 compaction/review requests; A: §5.2 review uses the generic model-turn port",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let pullTarget: ConformanceHarness | null = null;
      const adapter = env.adapter((context) => context.attemptIndex < 13
        ? plainText(context, `answer ${context.attemptIndex}`)
        : [started(), tool("tc_review_01", "reviews.submit", { alpha_id: "alpha-demo", observations: [], assessment: null, keep: [], limits: [], next_test: null, decision: null }),
          awaitTools(["tc_review_01"]), started(), text("Review submissions belong to a review task."), end()],
      { pull: { materialize: (request, signal) => (pullTarget as ConformanceHarness).materializer.materialize(request, signal) } }) as ProviderTestAdapter;
      const h = env.harness(adapter, { contextV1: true });
      pullTarget = h;
      const session = await h.createSession();
      for (let index = 0; index < 14; index += 1) {
        await h.send(session.session_id, `message ${index} `.padEnd(4_000, "x"));
        await drained(h);
      }
      const compaction = (await h.view()).checkpoints.find((row) => row.kind === "COMPACTION");
      c.ok("the consumer compacted the history deterministically (no provider summarization call)", compaction !== undefined);
      const last = adapter.pulls.at(-1);
      const blocks = last && last.ok ? last.content.blocks.map((block) => block.ref) : [];
      c.ok("the adapter pulled the compaction as a content block (CI-13)", compaction !== undefined && blocks.includes(`compaction:${compaction.checkpoint_id}`), blocks, "ADAPTER_STATEMENT");
      c.ok("every pull succeeded", adapter.pulls.length > 0 && adapter.pulls.every((pull) => pull.ok), adapter.pulls.filter((pull) => !pull.ok).map((pull) => !pull.ok && pull.refusal), "ADAPTER_STATEMENT");
      // A3-H (A3 §14.2): the host side: the stored plan of the attempt that ran after the compaction names that checkpoint, which the pull renders.
      const plans = (await h.view()).plan_block_refs ?? {};
      const naming = Object.entries(plans).filter(([, refs]) => compaction !== undefined && refs.includes(`compaction:${compaction.checkpoint_id}`)).map(([attemptId]) => attemptId);
      c.ok("host: a stored delivery plan names the compaction checkpoint", naming.length > 0, Object.keys(plans).length === 0 ? "this backend's view carries no plans" : naming);
      const review = payloadOf(eventsOf(await h.activity(session.session_id), "tool.call.completed").at(-1));
      c.eq("reviews.submit outside a review task is refused at the gateway", [review.outcome, review.failure_code], ["DENIED", "TOOL_NOT_IN_TASK_KIND"]);
      c.said("the bridge saw only the generic turn operations", [...new Set(adapter.turnCalls())].sort(), ["startTurn", "streamTurn", "submitToolResults"]);

      // S11-K2 (A: 5.9): the positive branch. A person's review request opens a REVIEW task; the scripted model submits its findings through
      // the generic turn port and the real gateway; the review is persisted and READY once the turn completes. The evidence readiness read
      // is the labelled FIXTURE reader (`PASS · fixture`); nothing is approved, planned or run.
      const reviewer = env.adapter(() => [started(), tool("tc_review_02", "reviews.submit", { alpha_id: "alpha-demo", observations: [], assessment: null,
        keep: [{ text: "the pinned run is the one reviewed", refs: [RUN_ID] }], limits: [], next_test: null, decision: null }),
      awaitTools(["tc_review_02"]), started(), text("Review submitted; the person decides what to keep."), end()]) as ProviderTestAdapter;
      const r = env.harness(reviewer, { config: { FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
        AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: 5_000 }, evidence: new ReviewReadyFixtureEvidence() });
      if (!r.reviews) {
        c.ok("the review path is wired on this backend", false, "no memory tables");
        return;
      }
      c.fixture = true;
      const reviewed = await r.createSession("ASK", [{ ref_kind: "RUN", ref: RUN_ID }, { ref_kind: "ALPHA", ref: "alpha-demo" }]);
      const receipt = await r.reviews.request(r.actor, r.workspace, { session_id: reviewed.session_id, scope: { run_ids: [RUN_ID] }, idempotency_key: r.key("review") });
      await drained(r);
      const submitted = payloadOf(eventsOf(await r.activity(reviewed.session_id), "tool.call.completed").at(-1));
      c.eq("reviews.submit inside the REVIEW task passes the gateway and the service", [submitted.name, submitted.outcome], ["reviews.submit", "SUCCEEDED"]);
      c.eq("the REVIEW task completed", (await r.view()).tasks[receipt.task_id]?.state, "COMPLETED");
      const detail = (await r.reviews.get(r.actor, r.workspace, receipt.review_id)).body;
      c.eq("the review is persisted and READY", [detail.state, detail.output !== null], ["READY", true]);
      c.eq("a review creates no approval, plan or command", [(await r.view()).approvals.length, (await r.view()).planRevisions.length, (await r.view()).commands.length], [0, 0, 0]);
      c.said("the review turn used the generic turn operations only", [...new Set(reviewer.turnCalls())].sort(), ["startTurn", "streamTurn", "submitToolResults"]);
      // A3-H (A3 §14.2): the host side of "generic": the review's model turn is an ordinary REVIEW task attempt with the generic event types only.
      const reviewEvents = new Set((await r.view()).events.map((row) => row.type));
      c.ok("host: the review turn stored generic turn / tool events only", [...reviewEvents].every((type) => /^(turn|tool\.call|text|usage|task|snapshot|interaction)\./.test(type)), [...reviewEvents]);
    },
  },
  {
    id: "S14_USER_REVOKED",
    title: "membership revoked mid-stream; AUTH_REVOKED; reconnect refused typed",
    addendum: "A: §5.3 revoke user; A: §7.3; F11-04; BR-104 consumer",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let h: ConformanceHarness | null = null;
      const adapter = env.adapter((context) => context.attemptIndex === 0
        ? [started(), text("Reading"), { marker: "revoke" }, tool("tc_revoked_01", "research.read_session_context", {}), text("never persisted"), awaitTools(["tc_revoked_01"])]
        : [started(), bridgeError("AUTH_REVOKED", "RECONNECT_CONNECTION", false)], {
        onMarker: async (name) => {
          if (name === "revoke") await h?.revokeMembership(); // S11-E1: a repository backend revokes in the database
        },
      }) as ProviderTestAdapter;
      h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Read the context.");
      await drained(h);
      const completed = (await h.view()).events.filter((row) => row.type === "tool.call.completed").map((row) => row.payload);
      c.eq("the tool after the revocation is refused, never dispatched", [completed[0]?.outcome, completed[0]?.failure_code], ["DENIED", "MEMBERSHIP_REVOKED"]);
      c.eq("the model turn was cancelled at once by policy",
        [(await h.view()).attempts[sent.attempt.attempt_id]?.terminal_reason, (await h.view()).tasks[sent.task.task_id]?.state_reason], ["CANCELLED_BY_POLICY", "MEMBERSHIP_REVOKED"]);
      c.said("the adapter received no tool result", adapter.submittedTools.length, 0);
      // A3-H (A3 §14.2): the host never continued the model: after the refused call the stored events end the turn; no TOOL_RESULTS continuation.
      const order = storedOrder((await h.view()).events);
      c.eq("host: the refused call is followed by turn.cancelled, and no continuation turn.started is stored",
        [order.slice(order.indexOf("tool.call.completed"), order.indexOf("tool.call.completed") + 2), order.filter((type) => type === "turn.started(TOOL_RESULTS)").length],
        [["tool.call.completed", "turn.cancelled"], 0]);
      c.ok("no text after the revocation was persisted", !((await h.view()).turns[sent.attempt.turn_id]?.text ?? "").includes("never persisted"));
      c.ok("the capability caches of every instance were invalidated (shared row)", (await h.view()).invalidations.some((row) => row.reason === "MEMBERSHIP_REVOKED"));
      const reconnect = await h.messages.retry(h.actor, sent.attempt.turn_id, { idempotency_key: h.key("retry") }).then(() => null, (error: { code?: string; status?: number }) => error);
      c.eq("a reconnect / retry by the revoked actor is refused typed (neutral 404)", [reconnect?.status, reconnect?.code], [404, "AI_NATIVE_TURN_NOT_FOUND"]);

      const h2 = env.harness(adapter);
      const session2 = await h2.createSession();
      const sent2 = await h2.send(session2.session_id, "Hello");
      await drained(h2);
      c.eq("AUTH_REVOKED is not retryable (S7 rules): the task failed", (await h2.view()).tasks[sent2.task.task_id]?.state, "FAILED");
      const retry = await h2.messages.retry(h2.actor, sent2.attempt.turn_id, { idempotency_key: h2.key("retry") }).then(() => null, (error: { code?: string }) => error);
      c.eq("retry after AUTH_REVOKED is refused typed", retry?.code, "AI_NATIVE_TURN_NOT_RETRYABLE");
      c.ok("AUTH_REVOKED invalidated the capability caches of every instance", (await h2.view()).invalidations.some((row) => row.reason === "AUTH_REVOKED"));
    },
  },
  {
    id: "S15_LATE_RESPONSE",
    title: "late events and a late answer",
    addendum: "A: §5.3 response tới trễ",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      const adapter = env.adapter((context) => context.attemptIndex === 0
        ? [started(), text("Done."), end(), { event: "text.delta", payload: { block_index: 0, text: " late" }, late: true },
          { event: "tool.call.completed", payload: { tool_call_id: "tc_late_01", name: "research.read_session_context", arguments: {}, arguments_complete: true }, late: true }]
        : [started(), { event: "interaction.requested", payload: { schema_version: "ai_native.user_interaction.v1", interaction_id: "interaction_late", task_id: context.taskId,
          revision: 1, kind: "clarification", status: "AWAITING_USER", title: "Pick one",
          questions: [{ id: "q", type: "single_choice", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], allow_free_text: false, required: true }], effect: "CONTEXT_ONLY" } },
        awaitInteraction("interaction_late")]) as ProviderTestAdapter;
      const h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Finish.");
      await drained(h);
      c.eq("events after the terminal event are ignored", (await h.view()).turns[sent.attempt.turn_id]?.text, "Done.");
      c.ok("a late tool call never ran", !(await h.view()).checkpoints.some((row) => row.tool_call_id === "tc_late_01"));
      const second = await h.send(session.session_id, "Ask me.");
      await drained(h);
      const waiting = (await h.view()).interactions.find((row) => row.status === "AWAITING_USER");
      await h.messages.control(h.actor, second.task.task_id, { control: "STOP", idempotency_key: h.key("stop") });
      const late = waiting ? await h.messages.reply(h.actor, waiting.interaction_id, { revision: waiting.revision, answers: [{ question_id: "q", option_ids: ["a"], free_text: null }],
        skipped: false, idempotency_key: h.key("reply") }).then(() => null, (error: { code?: string }) => error) : null;
      c.eq("an answer after Stop is refused typed (superseded)", late?.code, "AI_NATIVE_INTERACTION_SUPERSEDED");
      c.said("nothing was submitted to the model for it", adapter.submittedInteractions.length, 0);
      // A3-H (A3 §14.2): the host side: the card is SUPERSEDED, no answer was stored, and no INTERACTION_RESULT continuation started.
      const stored = await h.view();
      c.eq("host: the interaction is SUPERSEDED and no ANSWERED checkpoint was stored",
        [stored.interactions.map((row) => row.status), stored.checkpoints.filter((row) => row.kind === "INTERACTION" && (row.payload as { phase?: string }).phase === "ANSWERED").length],
        [["SUPERSEDED"], 0]);
      c.eq("host: no interaction.answered event and no INTERACTION_RESULT continuation",
        storedOrder(stored.events).filter((type) => type === "interaction.answered" || type === "turn.started(INTERACTION_RESULT)"), []);
      c.ok("host: the late tool call stored no event", !stored.events.some((row) => row.type.startsWith("tool.call.") && row.payload.tool_call_id === "tc_late_01"));
    },
  },
  {
    id: "O1_ONE_ORCHESTRATOR",
    title: "one orchestrator: a bridge with its own SDK loop is refused",
    addendum: "A: §5.4 không có hai orchestrator",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      const adapter = env.adapter((context) => plainText(context), {
        capabilities: (doc) => ({ ...doc, contract: { ...doc.contract, exchange_loop_mode: "SDK_LOOP_WITH_GATEWAY_CALLBACK" } }),
      }) as ProviderTestAdapter;
      const h = env.harness(adapter);
      const session = await h.createSession();
      const sent = await h.send(session.session_id, "Hello");
      await drained(h);
      const failed = payloadOf(eventsOf(await h.activity(session.session_id), "turn.failed")[0]);
      c.eq("refused as contract-incompatible before any turn", failed.code, "PROVIDER_CONTRACT_INCOMPATIBLE");
      c.said("zero turn calls reached the bridge", adapter.turnCalls(), []);
      c.eq("host: no turn.started was stored", (await h.view()).events.filter((row) => row.type === "turn.started").length, 0); // A3-H
      c.eq("the attempt failed typed", (await h.view()).attempts[sent.attempt.attempt_id]?.status, "FAILED");
    },
  },
  {
    id: "O2_RECEIPT_BEFORE_DEPENDENT_WORK",
    title: "identity and receipt persisted before dependent work",
    addendum: "A: §5.4 persist identity và receipt trước khi tiếp tục",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let h: ConformanceHarness | null = null;
      const seen: Record<string, boolean> = {};
      let args: Record<string, unknown> = {};
      const adapter = env.adapter(() => [started(), tool("tc_order_01", "draft.propose_change", args), awaitTools(["tc_order_01"]), started(), text("ok"), end()], {
        onStart: async (request) => {
          const resolved = await h!.actorContexts.resolve(request.actor_context_ref);
          seen.binding = resolved?.kind === "ATTEMPT" && resolved.attempt_id === request.attempt_id && resolved.live;
        },
        onSubmitTools: async (results) => {
          const checkpoints = (await h!.view()).checkpoints; // S11-E1: read through the backend
          seen.receipt = results.every((result) => checkpoints.some((row) => row.kind === "TOOL_RESULT" && row.tool_call_id === result.tool_call_id));
        },
      });
      h = env.harness(adapter);
      const execute = h.tools.execute.bind(h.tools);
      h.tools.execute = async (name, toolArgs, context) => {
        seen.request = (await h!.view()).checkpoints.some((row) => row.kind === "TOOL_REQUEST" && row.tool_call_id === context.toolCallId);
        return execute(name, toolArgs, context);
      };
      const draft = await h.draft();
      args = proposalArgs(draft.draftId, draft.revisionId);
      const session = await h.createSession("BUILD", [{ ref_kind: "DRAFT", ref: draft.draftId }]);
      await h.send(session.session_id, "Propose.", "BUILD");
      await drained(h);
      c.said("the binding (actor context) resolves live when the turn starts", seen.binding, true);
      c.eq("the TOOL_REQUEST checkpoint exists when the tool runs", seen.request, true);
      c.said("the TOOL_RESULT receipt exists when results are submitted", seen.receipt, true);
      // A3-H (A3 §14.2): the host order of the same facts: a binding for the attempt; request before result; the continuation
      // (the model's next step, which needs the result) stored after the completed call.
      const stored = await h.view();
      c.eq("host: one provider binding for the attempt", stored.bindings.length, 1);
      c.eq("host: TOOL_REQUEST is stored before TOOL_RESULT for the call",
        stored.checkpoints.filter((row) => row.tool_call_id === "tc_order_01").map((row) => row.kind), ["TOOL_REQUEST", "TOOL_RESULT"]);
      const order = storedOrder(stored.events);
      const completedAt = order.indexOf("tool.call.completed");
      c.ok("host: tool.call.requested → tool.call.completed → the next turn.started, in that stored order",
        order.indexOf("tool.call.requested") >= 0 && order.indexOf("tool.call.requested") < completedAt && order.slice(completedAt + 1).some((type) => type.startsWith("turn.started(")), order);
    },
  },
  {
    id: "O3_PROVIDER_RETRY_NEVER_RERUNS",
    title: "a provider failure after a committed side effect: the retry reuses the receipt",
    addendum: "A: §5.4 retry provider không tự retry side-effect tool đã xong; CA-21",
    lane: "SCRIPTED",
    async run(env) {
      const c = env.checks;
      let args: Record<string, unknown> = {};
      const adapter = env.adapter(() => [started(), tool("tc_once_01", "draft.propose_change", args), awaitTools(["tc_once_01"]), started(),
        bridgeError("PROVIDER_UNAVAILABLE", "NEW_ATTEMPT", true, "TOOL_RESULTS_COMMITTED")]);
      const h = env.harness(adapter);
      const draft = await h.draft();
      args = proposalArgs(draft.draftId, draft.revisionId);
      const session = await h.createSession("BUILD", [{ ref_kind: "DRAFT", ref: draft.draftId }]);
      const sent = await h.send(session.session_id, "Propose once.", "BUILD");
      await drained(h);
      c.eq("first attempt failed after the committed tool", (await h.view()).attempts[sent.attempt.attempt_id]?.status, "FAILED");
      const retried = await h.messages.retry(h.actor, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
      await drained(h);
      const reused = (await h.view()).checkpoints.find((row) => row.kind === "TOOL_RESULT" && row.attempt_id === retried.attempt.attempt_id);
      c.eq("the retry reused the receipt, nothing dispatched", (reused?.payload as { dispatched?: boolean } | undefined)?.dispatched, false);
      c.eq("the side effect happened exactly once", (await h.view()).proposals.length, 1);
    },
  },
];

// ---------------------------------------------------------------- runner

export interface SmokeOptions {
  lane?: SmokeLane;
  /** The registered bridge of the live lane (by configuration; never the test adapter). */
  bridge?: () => AgentBridgePort;
  /** AI_NATIVE_EGRESS_POLICY for the live lane. */
  policy?: string;
  /** Scenario ids to run (default: all). */
  only?: readonly string[];
  /** S11-E1 (C2 leftover): the harness factory (default: the memory wiring); the server lane passes the repository backend. */
  harness?: (options: ConformanceHarnessOptions) => ScenarioHarness;
}

const NOT_RUN_SCRIPTED = "scripted model events need the test adapter (A: §5.3); live qualification is Bobby's (BR-10, BR-102)";

/** Run the scenarios against the adapter the options select (the test adapter by default). */
export async function runProviderSmoke(options: SmokeOptions = {}): Promise<SmokeSummary> {
  const lane = options.lane ?? "TEST_ADAPTER";
  const results: ScenarioResult[] = [];
  for (const scenario of CONFORMANCE_SCENARIOS) {
    if (options.only && !options.only.includes(scenario.id)) continue;
    const base = { id: scenario.id, title: scenario.title, addendum: scenario.addendum, lane: scenario.lane };
    if (lane === "BRIDGE" && scenario.lane === "SCRIPTED") {
      results.push({ ...base, status: "NOT_RUN", label: `NOT_RUN · ${NOT_RUN_SCRIPTED}`, reason: NOT_RUN_SCRIPTED, checks: [] });
      continue;
    }
    if (lane === "BRIDGE" && !options.bridge) {
      results.push({ ...base, status: "NOT_RUN", label: "NOT_RUN · no bridge registered", reason: "no bridge registered (BR-10)", checks: [] });
      continue;
    }
    const checks = new Checks();
    const env: ScenarioEnv = {
      lane,
      checks,
      adapter: (script, adapterOptions) => (lane === "BRIDGE" ? (options.bridge as () => AgentBridgePort)() : new ProviderTestAdapter(script, adapterOptions)),
      harness: (adapter, harnessOptions = {}) => (options.harness ?? conformanceHarness)({
        adapter,
        policy: harnessOptions.policy ?? (lane === "BRIDGE" ? options.policy : undefined),
        config: { ...(harnessOptions.contextV1 ? { FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8 } : {}), ...harnessOptions.config },
        contextV1: harnessOptions.contextV1 === true,
        ...(harnessOptions.evidence ? { evidence: harnessOptions.evidence } : {}), // S11-K2 (A: 5.9)
      }),
    };
    try {
      await scenario.run(env);
      const failed = checks.list.filter((check) => !check.ok);
      const status: ScenarioStatus = checks.list.length > 0 && failed.length === 0 ? "PASS" : "FAIL";
      const label = status === "PASS" ? (lane === "BRIDGE" ? "PASS · live bridge (unscripted checks only)" : checks.fixture ? "PASS · fixture" : "PASS · test adapter") : "FAIL";
      results.push({ ...base, status, label, reason: failed.length > 0 ? failed.map((check) => check.name).join("; ") : null, checks: checks.list });
    } catch (error) {
      results.push({ ...base, status: "FAIL", label: "FAIL", reason: `threw: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`.slice(0, 400), checks: checks.list });
    }
  }
  const totals: Record<ScenarioStatus, number> = { PASS: 0, FAIL: 0, NOT_RUN: 0 };
  for (const result of results) totals[result.status] += 1;
  return { schema_version: "ai_native.provider_smoke.v1", lane, adapter: lane === "BRIDGE" ? "registered bridge" : "ProviderTestAdapter (TEST_ADAPTER)", totals, results };
}

/** One line per scenario, then the totals (the smoke runner's console summary). */
export function formatSmokeSummary(summary: SmokeSummary): string {
  const lines = summary.results.map((result) => `${result.status.padEnd(7)} ${result.id.padEnd(40)} ${result.label}${result.status === "FAIL" && result.reason ? ` · ${result.reason}` : ""}`);
  return [
    `AI Native provider smoke · lane ${summary.lane} · adapter ${summary.adapter} · workspace ${CONFORMANCE_WORKSPACE}`,
    ...lines,
    `totals: PASS ${summary.totals.PASS} · FAIL ${summary.totals.FAIL} · NOT_RUN ${summary.totals.NOT_RUN}`,
  ].join("\n");
}
