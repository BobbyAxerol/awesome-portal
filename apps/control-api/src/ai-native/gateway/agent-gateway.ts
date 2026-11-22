/**
 * AgentGateway: the AI Native side of the exchange loop (handoff §9.2,
 * STEPWISE_CONTINUATION, DX-15).
 *
 * For one attempt it selects an enabled model profile, checks policy before
 * every `startTurn` / continuation, persists every bridge event as a typed
 * session event (gapless sequence) before acting on it, validates complete
 * tool arguments, checkpoints before any tool runs, runs an allowed READ
 * tool once, persists interactions, upserts usage receipts, and closes the
 * attempt on a terminal event or on Stop.
 *
 * What it never does: it never dispatches a partial or unlisted tool call
 * (HF-V1-06); never lets an interaction answer grant compute (HF-V1-07);
 * never runs a tool twice on a replay or on a retry (the TOOL_RESULT
 * checkpoint of this attempt, or of an earlier attempt of the same turn, is
 * reused — DX-30);
 * never holds a transaction across a provider call; never falls back to
 * another provider or account; never sends provider continuation, raw tool
 * output or a request key to the browser; and Stop cancels the model attempt
 * only, never a QuantBT run.
 *
 * NA-05: a tool's typed refusal (`ToolRefusal`) is answered DENIED and a typed
 * failure (`ToolFailure`) FAILED with its own code; the evidence card of a
 * `research.read_evidence` read rides on the persisted `tool.call.completed`
 * event and in its TOOL_RESULT checkpoint, so Activity, SSE and a retry that
 * reuses the receipt all carry the same card.
 *
 * S11-B2 (F14-02): every model tool call, a retry's reuse included, passes
 * one gate before anything runs: the session owner is still a member, the
 * catalog / mode / task kind / schema check, the recorded subset, the
 * deployment flags (when config is bound), then egress. Without the provider
 * hooks a lost membership also cancels the model turn (POLICY) before a
 * start, resume or continuation sends anything (A: §7.3).
 *
 * S11-C2 (F11-04, BR-104, BR-97, A: §5.4): a revocation seen between events
 * ends the model turn at once (POLICY, typed reason): a tool refused for a
 * lost membership, or a question card asked of a non-member, stops reading
 * the stream, so nothing more is dispatched, written or submitted. Before
 * tool results leave, the classes of their tools are re-checked under the
 * current policy and consents (provider hooks on); a refusal cancels the
 * model turn and submits nothing. The provider hooks' `observe` is awaited
 * (its shared cache invalidation lands before the event is acted on). The
 * gateway is the one orchestrator (`provider/orchestration.ts`).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";

import { AI_NATIVE_BRIDGE, AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeError } from "../ai-native.error"; // S11-B2 (F7-07)
import type {
  AgentBridgePort,
  BridgeErrorV1,
  BridgeEvent,
  BridgeModelProfileV1,
  BridgeRequest,
  Capabilities,
  InteractionResult,
  ToolResult,
  TurnCancelledPayloadV1,
  TurnHandle,
} from "../bridge/contract";
import { BRIDGE_REF_PATTERN } from "../bridge/contract";
import { BridgeStreamLostError, isBridgeError } from "../bridge/port";
import { AiNativeClock } from "../clock";
import { CORE_POLICY_PACK } from "../context/manifest";
import { PROMPT_LAYOUT_VERSION_V1 } from "../context/compiler"; // S7-B2-F1
import { AiNativeEventsFanout } from "../events.fanout";
import { newAiNativeId } from "../ids";
import { toPublicEvent, toPublicInteraction } from "../projection";
import { AiNativeInteractionQuestionSchema, type AiNativeTaskState } from "../session.contract";
import { AiNativeToolCardSchema, type AiNativeToolCard } from "../session.contract";
import {
  TERMINAL_ATTEMPT_STATUSES,
  type AiNativeStore,
  type AiNativeTx,
  type AttemptRow,
  type EventDraft,
  type InteractionRow,
  type OutboxRow,
  type SessionContextRow,
  type SessionRow,
  type TaskRow,
  type TurnRow,
} from "../session.store";
import { AiNativeUsageConsumer, receiptCounters } from "../usage/usage-consumer";
import { checkToolCall, modelMayInvoke } from "./policy";
// S7-B2 (DX-215)
import { checkAttemptSubset, recordedToolSubset } from "./policy";
import { recordExposures } from "../profile/exposure.service";
import { AiNativeToolExecutor, ToolOutcomeError, ToolReadFailure } from "./tools";
import { citedReadContent } from "./read-citation";
// S8-B1 (DX-236…DX-239): provider selection, attempt binding and egress hooks; absent or flag off → the S7 path.
import type { ToolCheck } from "./policy";
import type { AiNativeProviderGateway, PreparePhase, PreparedProvider, ProviderFailure } from "../provider/gateway-hooks";
import { AI_NATIVE_PROVIDER_GATEWAY } from "../provider/provider.tokens";
// S11-B2 (F14-02): the deployment flags of the gateway's flag gate; absent → no flag gate (the executors' typed refusals stay the guard).
import { CONTROL_API_CONFIG } from "../../tokens";
import { checkToolFlags, type ToolSubsetFlags } from "./policy";
import { checkToolSideEffect } from "./policy"; // S11-K2 (A: 7.3c)
import { ToolFailure } from "./tools";
// S11-C3 (BR-108): in-process operations metrics (TTFT, model latency, tool latency).
import { AI_NATIVE_OPS_METRICS, opsMonotonicMs } from "../metrics/ops-metrics";
// S11-E1 (C1 leftover): the evaluation scope an attempt's plan recorded, handed to the tool context (evidence cache facts).
import { evaluationScopeOfPlan } from "../context/evidence-cache-reader";
// S11-K1 (audit 5.3): the budget ref of a v1 plan resolves to the authority document recorded with it.
import { ANX01_BUDGET_REF, resolveBudgetRef } from "../context/budget-ref";
// A3-E (A3 §10.1–§10.2, DX-436 (1)): the work's authority binding, re-checked before every new tool / provider send.
import {
  AI_NATIVE_AUTHORITY_FACTS,
  authorityRefusal,
  parseAuthorityBinding,
  type AiNativeAuthorityBinding,
  type AiNativeAuthorityFactsReader,
  type AiNativeAuthorityScope,
} from "../authority/session-authority";

/** `text.delta` batching (API_AND_TOOL §5): flush at 400 chars or 150 ms. */
export const TEXT_FLUSH_CHARS = 400;
export const TEXT_FLUSH_MS = 150;
const MAXIMUM_TURN_TEXT = 65_536;
/** One `text.delta` row stays far below the 128 KiB payload bound even at 4 bytes per character. */
const TEXT_EVENT_MAX_CHARS = 16_384;
const MAXIMUM_RESUMES_PER_RUN = 3;

const ToolNamePattern = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const BridgeInteractionSchema = z.object({
  interaction_id: z.string().regex(BRIDGE_REF_PATTERN),
  revision: z.number().int().min(1).max(2_147_483_647),
  kind: z.enum(["clarification", "suggestion"]),
  status: z.literal("AWAITING_USER"),
  title: z.string().min(1).max(200),
  questions: z.array(AiNativeInteractionQuestionSchema).min(1).max(5),
  effect: z.literal("CONTEXT_ONLY"),
}).passthrough();

interface AttemptContext {
  session: SessionRow;
  task: TaskRow;
  agentTurn: TurnRow;
  attempt: AttemptRow;
  context: SessionContextRow;
}

interface LiveRun {
  abort: AbortController;
  handle: TurnHandle | null;
  request: BridgeRequest | null;
  runtimeLabel: BridgeModelProfileV1["runtime_label"];
  /** Highest bridge sequence seen in this process (persisted or buffered). */
  seen: number;
  results: Map<string, ToolResult>;
  interactionByBridgeRef: Map<string, string>;
  buffer: { text: string; blockIndex: number; stepIndex: number; firstAt: number; lastSequence: number } | null;
  /** S12-P11 (D2): the timer that flushes a buffer the stream stopped feeding, and the chain that keeps flushes in order. */
  idleFlush?: ReturnType<typeof setTimeout> | null;
  flushChain?: Promise<void>;
  /** S8-B1 (DX-237): the attempt's provider binding and egress rules (provider flag on only). */
  provider?: PreparedProvider;
  /** S11-C2 (BR-97): the tool name behind each pending result, for the class re-check before submission. */
  resultTools?: Map<string, string>;
  /** S11-C3 (BR-108): when a fresh turn was handed to the bridge, when its current step began, and whether its first text was seen. */
  opsStartedAtMs?: number;
  opsStepStartedAtMs?: number;
  opsAfterTools?: boolean;
  opsFirstTextSeen?: boolean;
  /** A3-E: the binding this unit of work acts under (the outbox row's, else the attempt's); null = none. */
  authority?: AiNativeAuthorityBinding | null;
  /** A3-E: the authority refusal a tool call was denied for (the model turn ends after it is recorded). */
  authorityRefused?: string;
}

type StepOutcome =
  | { kind: "AWAITING_TOOL_RESULTS"; results: ToolResult[] }
  | { kind: "AWAITING_INTERACTION" }
  | { kind: "TERMINAL" }
  | { kind: "CLOSED" };

type FailurePayload = {
  code: BridgeErrorV1["code"] | /* S8-B1 (DX-242) */ ProviderFailure["code"];
  retryable: boolean;
  consumer_action: BridgeErrorV1["consumer_action"];
  side_effect_state: BridgeErrorV1["side_effect_state"];
  retry_after_seconds: number | null;
  message_safe: string;
};

const TERMINAL_TASK: ReadonlySet<AiNativeTaskState> = new Set(["STOPPED", "COMPLETED", "FAILED"]);

@Injectable()
export class AgentGateway {
  private readonly live = new Map<string, LiveRun>();
  private readonly usage = new AiNativeUsageConsumer();

  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AI_NATIVE_BRIDGE) private readonly bridge: AgentBridgePort,
    @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(AiNativeToolExecutor) private readonly tools: AiNativeToolExecutor,
    /* S8-B1 (DX-236…DX-239): provider hooks; absent (or FEATURE_AI_NATIVE_PROVIDER off) → the S7 gateway byte for byte. */
    @Optional() @Inject(AI_NATIVE_PROVIDER_GATEWAY) private readonly provider: AiNativeProviderGateway | null = null,
    /* S11-B2 (F14-02): the flags of `checkToolFlags`; absent → no flag gate at the gateway. */
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly flags: ToolSubsetFlags | null = null,
    /* A3-E (A3 §10.2): the Portal session / account facts reader; absent → no authority check (old wirings byte for byte). */
    @Optional() @Inject(AI_NATIVE_AUTHORITY_FACTS) private readonly authority: AiNativeAuthorityFactsReader | null = null,
  ) {}

  /** Run one claimed outbox row to its next durable boundary. */
  async process(row: OutboxRow): Promise<void> {
    const attemptId = String(row.payload.attempt_id ?? "");
    const ctx = await this.load(attemptId);
    if (!ctx || TERMINAL_ATTEMPT_STATUSES.has(ctx.attempt.status) || TERMINAL_TASK.has(ctx.task.state)) return;
    if (this.live.has(attemptId)) return;
    const run: LiveRun = {
      abort: new AbortController(),
      handle: null,
      request: null,
      runtimeLabel: "NOT_ENABLED",
      seen: ctx.attempt.bridge_last_sequence,
      results: new Map(),
      interactionByBridgeRef: new Map(),
      buffer: null,
      authority: parseAuthorityBinding(row.payload.authority_binding ?? ctx.attempt.authority_binding ?? null), // A3-E
    };
    this.live.set(attemptId, run);
    try {
      // S12-P2A (QF-SH-06): a paused task schedules nothing; a not-yet-started step (or an answered card's continuation) is held here.
      const fresh = row.kind === "TURN_START" ? ctx.attempt.status === "PENDING" : ctx.attempt.status === "AWAITING_INTERACTION";
      if (ctx.task.state === "PAUSED" && fresh
        && await this.holdIfPaused(ctx, row.kind === "TURN_START" ? "TURN_START" : "TURN_CONTINUE_INTERACTION",
          row.kind === "TURN_START" ? null : String(row.payload.interaction_id ?? ""), [])) return;
      // A3-E (A3 §10.2): nothing is sent to the provider (start, resume, continuation) on a session that ended.
      if (!(await this.authorityOrCancel(ctx, run, "EGRESS"))) return;
      if (row.kind === "TURN_START") await this.start(ctx, run);
      else await this.continueInteraction(ctx, run, String(row.payload.interaction_id ?? ""));
    } finally {
      this.live.delete(attemptId);
    }
  }

  /**
   * Stop for one attempt: abort the live stream, ask the bridge to cancel the
   * model turn, and close the attempt as `turn.cancelled`. Never a run effect.
   */
  async stop(attemptId: string): Promise<void> {
    const run = this.live.get(attemptId);
    let outcome: unknown = null;
    if (run) {
      run.abort.abort();
      // S12-P11 (D2): what was streamed before Stop is persisted before turn.cancelled, never dropped.
      const ctx = run.buffer ? await this.load(attemptId) : null;
      if (ctx) await this.flush(ctx, run);
      if (run.handle) outcome = await this.bridge.cancelModelTurn(run.handle, "USER").catch(() => null);
    } else {
      const ctx = await this.load(attemptId);
      if (!ctx || TERMINAL_ATTEMPT_STATUSES.has(ctx.attempt.status)) return;
      if (ctx.attempt.status !== "PENDING") {
        outcome = await this.bridge.cancelModelTurn(this.handleOf(ctx), "USER").catch(() => null);
      } else {
        outcome = { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: null };
      }
    }
    const cancelled = outcome !== null && !isBridgeError(outcome) ? (outcome as TurnCancelledPayloadV1) : null;
    await this.closeCancelled(attemptId, {
      requested_by: "USER",
      provider_stop: cancelled?.provider_stop ?? "BEST_EFFORT",
      quantbt_effect: "NONE_MODEL_TURN_ONLY",
    });
  }

  isLive(attemptId: string): boolean {
    return this.live.has(attemptId);
  }

  /**
   * S11-K2 (A: 5.5): an expired question card already cancelled this attempt
   * by POLICY in its own unit; release the provider's turn best effort. No
   * state is written here and nothing is retried.
   */
  async releaseExpired(attemptId: string): Promise<void> {
    const run = this.live.get(attemptId);
    if (run) {
      run.abort.abort();
      if (run.handle) await this.bridge.cancelModelTurn(run.handle, "POLICY").catch(() => null);
      return;
    }
    const ctx = await this.load(attemptId);
    if (ctx) await this.bridge.cancelModelTurn(this.handleOf(ctx), "POLICY").catch(() => null);
  }

  /**
   * S12-P2A (QF-SH-13): the person cancelled a question card; its attempt was already cancelled (USER) in the cancel unit. Release
   * the provider's turn best effort; no state is written here and nothing is retried.
   */
  async releaseCancelled(attemptId: string): Promise<void> {
    const run = this.live.get(attemptId);
    if (run) {
      run.abort.abort();
      if (run.handle) await this.bridge.cancelModelTurn(run.handle, "USER").catch(() => null);
      return;
    }
    const ctx = await this.load(attemptId);
    if (ctx) await this.bridge.cancelModelTurn(this.handleOf(ctx), "USER").catch(() => null);
  }

  /**
   * S12-P2A (QF-SH-06): the safe point of a PAUSE. Under the session lock: when the task is PAUSED, record a CONTROL checkpoint
   * `HELD` (what to schedule again on RESUME and which tool results wait to go back to the model) and answer true — the caller
   * then sends nothing and ends this live run. A RESUME (same lock) re-queues the held step; nothing already done runs again.
   */
  private async holdIfPaused(ctx: AttemptContext, resume: "TURN_START" | "TURN_CONTINUE_INTERACTION", interactionId: string | null,
    held: ReadonlyArray<{ tool_call_id: string; name: string | null }>): Promise<boolean> {
    return this.store.withSystem(async (tx) => {
      await tx.lockSession(ctx.session.session_id);
      const task = await tx.getTask(ctx.task.task_id);
      if (!task || task.state !== "PAUSED") return false;
      const now = this.clock.now(); // read only when holding (a step clock of a test keeps its timeline otherwise)
      await tx.insertCheckpoint({
        checkpoint_id: newAiNativeId("chk"), task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id, attempt_id: ctx.attempt.attempt_id, kind: "CONTROL",
        tool_call_id: null, payload: { control: "PAUSE", phase: "HELD", resume, interaction_id: interactionId, held_tool_results: held }, created_at: now,
      });
      return true;
    });
  }

  /**
   * S12-P2A (QF-SH-08): a RESUME re-queued a step held at AWAITING_TOOL_RESULTS. The held results are read back from their
   * TOOL_RESULT checkpoints (never re-run), the same gates as a fresh submission apply (membership / provider prepare, results
   * egress), then they go to the model and the stream is driven as before.
   */
  private async resumeHeld(ctx: AttemptContext, run: LiveRun, held: ReadonlyArray<{ tool_call_id: string; name: string | null }>): Promise<void> {
    const results: ToolResult[] = [];
    for (const entry of held) {
      const checkpoint = await this.store.withSystem((tx) => tx.findCheckpoint(ctx.attempt.attempt_id, "TOOL_RESULT", entry.tool_call_id));
      if (!checkpoint) {
        await this.fail(ctx, { ...failure("TIMEOUT", "A held tool result could not be read back; read receipts before any retry."),
          consumer_action: "RECONCILE_RECEIPTS_FIRST", side_effect_state: "TOOL_RESULTS_COMMITTED" });
        return;
      }
      results.push(checkpoint.payload.result as ToolResult);
      if (entry.name) this.noteResultTool(run, entry.tool_call_id, entry.name);
    }
    const selected = this.provider?.enabled() ? await this.prepareProvider(ctx, run, "CONTINUE") : await this.selectProfile(ctx);
    if (!selected) return;
    run.request = this.request(ctx, selected.capabilities, selected.profile, run.provider?.binding.binding_id);
    run.runtimeLabel = selected.profile.runtime_label;
    run.handle = this.handleOf(ctx);
    if (!(await this.resultsMayLeave(ctx, run, results))) return;
    let ack: unknown;
    try {
      ack = await this.bridge.submitToolResults(run.handle, results);
    } catch {
      ack = null;
    }
    if (ack === null || isBridgeError(ack)) {
      await this.fail(ctx, ack
        ? fromBridgeError(ack as BridgeErrorV1)
        : { ...failure("PROVIDER_UNAVAILABLE", "The AI provider did not accept the tool results."), side_effect_state: "TOOL_RESULTS_COMMITTED", consumer_action: "RECONCILE_RECEIPTS_FIRST" });
      return;
    }
    const resumed = await this.commit(ctx, [], async (tx) => {
      await tx.updateAttempt(ctx.attempt.attempt_id, { status: "STREAMING" });
      return [];
    });
    if (!resumed || run.abort.signal.aborted) return;
    await this.drive(ctx, run);
  }

  /**
   * S11-C3 (BR-108): TTFT once per fresh turn (startTurn → first text.delta,
   * tool steps included); model latency per bridge step (startTurn or the
   * tool results submission → the step's turn.completed / turn.failed).
   * Recover, resume and interaction continuations are not timed. Durations
   * use the process monotonic clock, never the injected AiNativeClock (a
   * fixture clock that steps per read would change committed timestamps).
   */
  private observeOps(run: LiveRun, measure: "ttft_ms" | "model_latency_ms", outcome: "COMPLETED" | "FAILED" | null): void {
    if (run.opsStartedAtMs === undefined) return;
    const now = opsMonotonicMs();
    if (measure === "ttft_ms") {
      if (run.opsFirstTextSeen) return;
      run.opsFirstTextSeen = true;
      AI_NATIVE_OPS_METRICS.observe("ttft_ms", Math.max(0, now - run.opsStartedAtMs), { phase: "START" });
      return;
    }
    if (run.opsStepStartedAtMs === undefined) return;
    AI_NATIVE_OPS_METRICS.observe("model_latency_ms", Math.max(0, now - run.opsStepStartedAtMs),
      { step: run.opsAfterTools ? "AFTER_TOOLS" : "FIRST", outcome: outcome ?? "COMPLETED" });
    run.opsStepStartedAtMs = undefined;
  }

  // ------------------------------------------------------------------ flow

  private async start(ctx: AttemptContext, run: LiveRun): Promise<void> {
    if (ctx.attempt.status !== "PENDING") {
      await this.recover(ctx, run);
      return;
    }
    const selected = this.provider?.enabled() ? await this.prepareProvider(ctx, run, "START") /* S8-B1 */ : await this.selectProfile(ctx);
    if (!selected) return;
    const verdict = modelMayInvoke("CHAT", ctx.task.binding.mode);
    if (!verdict.allowed) {
      await this.fail(ctx, { ...failure("CAPABILITY_UNSUPPORTED", "This conversation is not allowed in the current mode."), retryable: false, consumer_action: "NONE" });
      return;
    }
    run.request = this.request(ctx, selected.capabilities, selected.profile, run.provider?.binding.binding_id /* S8-B1 (DX-237) */);
    run.runtimeLabel = selected.profile.runtime_label;
    run.opsStartedAtMs = run.opsStepStartedAtMs = opsMonotonicMs(); // S11-C3 (BR-108)
    try {
      run.handle = await this.bridge.startTurn(run.request);
    } catch {
      await this.fail(ctx, failure("PROVIDER_UNAVAILABLE", "The AI provider did not accept the turn; nothing was dispatched."));
      return;
    }
    const opened = await this.commit(ctx, [], async (tx, now) => {
      await tx.updateAttempt(ctx.attempt.attempt_id, { status: "STREAMING", started_at: now });
      await tx.updateTurn(ctx.agentTurn.turn_id, { status: "STREAMING" });
      return [];
    });
    if (!opened || run.abort.signal.aborted) return;
    await this.drive(ctx, run);
  }

  /** A claimed TURN_START whose attempt already streamed (process restart): resume once from the persisted cursor. */
  private async recover(ctx: AttemptContext, run: LiveRun): Promise<void> {
    if (ctx.attempt.status === "AWAITING_INTERACTION") return;
    // S12-P2A (QF-SH-08): a step held at its safe point by a PAUSE and re-queued by a RESUME submits its stored results.
    if (ctx.attempt.status === "AWAITING_TOOL_RESULTS") {
      const control = await this.store.withSystem((tx) => (tx.latestControlCheckpoint ? tx.latestControlCheckpoint(ctx.task.task_id) : Promise.resolve(null)));
      if (control?.attempt_id === ctx.attempt.attempt_id && control.payload.control === "RESUME" && control.payload.rescheduled === true
        && Array.isArray(control.payload.held_tool_results)) {
        await this.resumeHeld(ctx, run, (control.payload.held_tool_results as Array<{ tool_call_id?: unknown; name?: unknown }>)
          .filter((entry) => typeof entry.tool_call_id === "string")
          .map((entry) => ({ tool_call_id: String(entry.tool_call_id), name: typeof entry.name === "string" ? entry.name : null })));
        return;
      }
    }
    const selected = this.provider?.enabled() ? await this.prepareProvider(ctx, run, "RECOVER") /* S8-B1 */ : await this.selectProfile(ctx);
    if (!selected) return;
    run.request = this.request(ctx, selected.capabilities, selected.profile, run.provider?.binding.binding_id /* S8-B1 (DX-237) */);
    run.runtimeLabel = selected.profile.runtime_label;
    try {
      run.handle = await this.bridge.resumeTurn({ ...run.request, resume: { after_sequence: run.seen, reason: "CONSUMER_RESTART" } });
    } catch {
      await this.fail(ctx, {
        ...failure("TIMEOUT", "The model turn could not be resumed after a restart; read receipts before any retry."),
        consumer_action: "RECONCILE_RECEIPTS_FIRST",
        side_effect_state: "UNKNOWN",
      });
      return;
    }
    await this.drive(ctx, run);
  }

  private async continueInteraction(ctx: AttemptContext, run: LiveRun, interactionId: string): Promise<void> {
    if (ctx.attempt.status !== "AWAITING_INTERACTION") return;
    const interaction = await this.store.withSystem((tx) => tx.getInteraction(interactionId));
    if (!interaction || interaction.attempt_id !== ctx.attempt.attempt_id
      || (interaction.status !== "ANSWERED" && interaction.status !== "SKIPPED")) return;
    const selected = this.provider?.enabled() ? await this.prepareProvider(ctx, run, "CONTINUE") /* S8-B1 (DX-239 c) */ : await this.selectProfile(ctx);
    if (!selected) return;
    // Policy is checked again before the continuation; the answer is CONTEXT_ONLY and widens nothing.
    const verdict = modelMayInvoke("CONTEXT_ONLY", ctx.task.binding.mode);
    if (!verdict.allowed) return;
    run.request = this.request(ctx, selected.capabilities, selected.profile, run.provider?.binding.binding_id /* S8-B1 (DX-237) */);
    run.runtimeLabel = selected.profile.runtime_label;
    run.handle = this.handleOf(ctx);
    const answers = (interaction.answer?.answers ?? []) as { question_id: string; option_ids: string[]; free_text: string | null }[];
    const result: InteractionResult = {
      schema_version: "ai_native.agent_bridge.interaction_result.v1",
      interaction_id: interaction.bridge_interaction_ref,
      task_id: ctx.task.task_id,
      turn_id: ctx.agentTurn.turn_id,
      attempt_id: ctx.attempt.attempt_id,
      expected_revision: interaction.revision,
      request_key: `${interaction.bridge_interaction_ref}:${interaction.revision}`,
      actor_context_ref: run.request.actor_context_ref,
      response: interaction.status === "SKIPPED" || answers.length === 0
        ? { kind: "SKIPPED" }
        : { kind: "ANSWERED", answers: answers as [typeof answers[number], ...typeof answers] },
      effect: "CONTEXT_ONLY",
    };
    let ack: unknown;
    try {
      ack = await this.bridge.submitInteractionResult(run.handle, result);
    } catch {
      ack = null;
    }
    if (ack === null || isBridgeError(ack)) {
      await this.fail(ctx, ack ? fromBridgeError(ack as BridgeErrorV1) : failure("PROVIDER_UNAVAILABLE", "The AI provider did not accept the answer; nothing was dispatched."));
      return;
    }
    const resumed = await this.commit(ctx, [], async (tx) => {
      await tx.updateAttempt(ctx.attempt.attempt_id, { status: "STREAMING" });
      await tx.updateTurn(ctx.agentTurn.turn_id, { status: "STREAMING" });
      return [];
    });
    if (!resumed || run.abort.signal.aborted) return;
    await this.drive(ctx, run);
  }

  private async drive(ctx: AttemptContext, run: LiveRun): Promise<void> {
    let resumes = 0;
    for (;;) {
      let outcome: StepOutcome;
      try {
        outcome = await this.consumeStep(ctx, run);
      } catch (error) {
        await this.flush(ctx, run);
        if (run.abort.signal.aborted) return;
        if (error instanceof BridgeStreamLostError && resumes < MAXIMUM_RESUMES_PER_RUN && run.request) {
          // S8-B1 (DX-239 c): membership and consents are re-checked before a resume; a loss cancels the model turn (POLICY).
          if (this.provider?.enabled() && !(await this.prepareProvider(ctx, run, "CONTINUE"))) return;
          if (!this.provider?.enabled() && !(await this.memberOrCancel(ctx, run))) return; // S11-B2 (A: §7.3)
          if (!(await this.authorityOrCancel(ctx, run, "EGRESS"))) return; // A3-E
          resumes += 1;
          try {
            run.handle = await this.bridge.resumeTurn({ ...run.request, resume: { after_sequence: run.seen, reason: "STREAM_LOST" } });
            continue;
          } catch {
            // fall through to the typed failure below
          }
        }
        await this.fail(ctx, {
          ...failure("TIMEOUT", "The model stream was lost; read receipts before any retry."),
          consumer_action: "RECONCILE_RECEIPTS_FIRST",
          side_effect_state: run.results.size > 0 ? "TOOL_RESULTS_COMMITTED" : "UNKNOWN",
        });
        return;
      }
      if (outcome.kind !== "AWAITING_TOOL_RESULTS") return;
      // S12-P2A (QF-SH-06): the safe point of a PAUSE: the results are already stored; nothing goes back to the model until RESUME.
      if (await this.holdIfPaused(ctx, "TURN_START", null,
        outcome.results.map((result) => ({ tool_call_id: result.tool_call_id, name: run.resultTools?.get(result.tool_call_id) ?? null })))) return;
      // S8-B1 (DX-239 c): membership and consents are re-checked before tool results leave; a loss cancels the model turn (POLICY).
      if (this.provider?.enabled() && !(await this.prepareProvider(ctx, run, "CONTINUE"))) return;
      if (!this.provider?.enabled() && !(await this.memberOrCancel(ctx, run))) return; // S11-B2 (A: §7.3)
      if (!(await this.authorityOrCancel(ctx, run, "EGRESS"))) return; // A3-E: no tool result leaves on an ended session
      if (!(await this.resultsMayLeave(ctx, run, outcome.results))) return; // S11-C2 (BR-97, BR-104)
      let ack: unknown;
      if (run.opsStartedAtMs !== undefined) { // S11-C3 (BR-108): the next model step starts with the tool results.
        run.opsStepStartedAtMs = opsMonotonicMs();
        run.opsAfterTools = true;
      }
      try {
        ack = await this.bridge.submitToolResults(run.handle as TurnHandle, outcome.results);
      } catch {
        ack = null;
      }
      if (ack === null || isBridgeError(ack)) {
        await this.fail(ctx, ack
          ? fromBridgeError(ack as BridgeErrorV1)
          : { ...failure("PROVIDER_UNAVAILABLE", "The AI provider did not accept the tool results."), side_effect_state: "TOOL_RESULTS_COMMITTED", consumer_action: "RECONCILE_RECEIPTS_FIRST" });
        return;
      }
      run.results.clear();
      const resumed = await this.commit(ctx, [], async (tx) => {
        await tx.updateAttempt(ctx.attempt.attempt_id, { status: "STREAMING" });
        return [];
      });
      if (!resumed) return;
    }
  }

  /** Consume one bridge step; every event is persisted before it is acted on. */
  private async consumeStep(ctx: AttemptContext, run: LiveRun): Promise<StepOutcome> {
    const handle = run.handle as TurnHandle;
    for await (const event of this.bridge.streamTurn(handle, { afterSequence: run.seen, signal: run.abort.signal })) {
      if (run.abort.signal.aborted) return { kind: "CLOSED" };
      if (event.turn_id !== handle.turnId || event.attempt_id !== handle.attemptId) continue;
      if (event.sequence <= run.seen) continue; // replay after resume: already persisted, never re-applied
      const outcome = await this.apply(ctx, run, event);
      if (outcome) return outcome;
    }
    await this.flush(ctx, run);
    if (run.abort.signal.aborted) return { kind: "CLOSED" };
    throw new BridgeStreamLostError("bridge step ended without a terminal event");
  }

  private async apply(ctx: AttemptContext, run: LiveRun, event: BridgeEvent): Promise<StepOutcome | null> {
    if (this.provider?.enabled()) await this.provider.observe(ctx.session, event, run.provider?.binding ?? null).catch(() => undefined); // S8-B1; S11-C2 awaited
    if (event.type === "text.delta") {
      this.observeOps(run, "ttft_ms", null); // S11-C3 (BR-108)
      await this.bufferText(ctx, run, event.sequence, event.step_index, event.payload.block_index, event.payload.text);
      return null;
    }
    await this.flush(ctx, run);
    switch (event.type) {
      case "turn.started": {
        const ok = await this.commit(ctx, [this.draft(ctx, "turn.started", {
          step_index: event.step_index,
          model_profile_ref: event.payload.model_profile_ref,
          runtime_label: run.runtimeLabel,
          capability_revision: event.payload.capability_revision,
          bridge_version: event.payload.bridge_version,
          continuation_of: event.payload.continuation_of,
        })], async (tx) => {
          await tx.updateAttempt(ctx.attempt.attempt_id, { bridge_version: event.payload.bridge_version });
          return [];
        }, event.sequence);
        run.seen = event.sequence;
        return ok ? null : { kind: "CLOSED" };
      }
      case "tool.call.completed":
        return this.onToolCall(ctx, run, event);
      case "interaction.requested":
        return this.onInteraction(ctx, run, event);
      case "usage.updated": {
        const ok = await this.commit(ctx, [], async (tx, now) => {
          const { row, inserted } = await this.usage.record(tx, ctx.attempt.attempt_id, event.payload.receipt, now);
          if (!inserted) return [];
          return [this.draft(ctx, "usage.updated", {
            usage_id: row.usage_id,
            usage_revision: row.usage_revision,
            final: row.final,
            availability: row.availability,
            counters: receiptCounters(row),
          })];
        }, event.sequence);
        run.seen = event.sequence;
        return ok ? null : { kind: "CLOSED" };
      }
      case "turn.completed":
        this.observeOps(run, "model_latency_ms", "COMPLETED"); // S11-C3 (BR-108)
        return this.onCompleted(ctx, run, event);
      case "turn.failed": {
        this.observeOps(run, "model_latency_ms", "FAILED"); // S11-C3 (BR-108)
        run.seen = event.sequence;
        await this.fail(ctx, fromBridgeError(event.payload.error), event.sequence);
        return { kind: "TERMINAL" };
      }
      case "turn.cancelled": {
        run.seen = event.sequence;
        await this.closeCancelled(ctx.attempt.attempt_id, {
          requested_by: event.payload.requested_by,
          provider_stop: event.payload.provider_stop,
          quantbt_effect: "NONE_MODEL_TURN_ONLY",
        }, event.sequence);
        return { kind: "TERMINAL" };
      }
      default:
        return null;
    }
  }

  private async onToolCall(ctx: AttemptContext, run: LiveRun, event: Extract<BridgeEvent, { type: "tool.call.completed" }>): Promise<StepOutcome | null> {
    const call = event.payload;
    const toolCallId = typeof call.tool_call_id === "string" && BRIDGE_REF_PATTERN.test(call.tool_call_id) ? call.tool_call_id : null;
    const publicName = typeof call.name === "string" && call.name.length <= 128 && ToolNamePattern.test(call.name) ? call.name : "unknown.tool";
    if (toolCallId === null) {
      // Without a usable id nothing can be answered or dispatched; fail the attempt typed.
      run.seen = event.sequence;
      await this.fail(ctx, { ...failure("MALFORMED_TOOL_CALL", "A tool call had no usable id; nothing was dispatched."), consumer_action: "NEW_ATTEMPT" }, event.sequence);
      return { kind: "TERMINAL" };
    }
    const requestKey = `${ctx.agentTurn.turn_id}:${ctx.attempt.attempt_id}:${toolCallId}`;
    const prior = await this.store.withSystem((tx) => tx.findCheckpoint(ctx.attempt.attempt_id, "TOOL_RESULT", toolCallId));
    if (prior) {
      run.results.set(toolCallId, prior.payload.result as ToolResult);
      this.noteResultTool(run, toolCallId, publicName); // S11-C2 (BR-97)
      run.seen = event.sequence;
      return null;
    }
    // S11-B2 (F14-02): one gate on every attempt path, a retry's reuse included: membership, catalog / mode / task kind / schema,
    // the recorded subset (S7-B2 DX-215), the deployment flags, then egress (S8-B1 DX-239 b). A refused call is never dispatched or reused.
    const check = await this.egressCheck(run, await this.gate(ctx, call, run));
    this.noteResultTool(run, toolCallId, publicName); // S11-C2 (BR-97)
    // A retry (DX-30): an earlier attempt of this turn already answered this call; reuse its receipt, never run it again.
    const earlier = await this.store.withSystem((tx) => tx.findTurnCheckpoint(ctx.agentTurn.turn_id, "TOOL_RESULT", toolCallId));
    if (earlier && earlier.attempt_id !== ctx.attempt.attempt_id && check.ok) {
      return this.reuseToolResult(ctx, run, event, toolCallId, publicName, requestKey, earlier.checkpoint_id, earlier.payload.result as ToolResult, earlier.payload.card);
    }
    if (!check.ok) {
      const result: ToolResult = {
        schema_version: "ai_native.agent_bridge.tool_result.v1",
        turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id,
        tool_call_id: toolCallId,
        request_key: requestKey,
        operation_receipt_ref: null,
        outcome: check.outcome,
        failure: { code: check.failure_code, message_safe: check.message_safe, retryable: false },
      };
      const ok = await this.commit(ctx, [this.draft(ctx, "tool.call.completed", {
        tool_call_id: toolCallId,
        name: publicName,
        outcome: check.outcome,
        operation_receipt_ref: null,
        truncated: false,
        failure_code: check.failure_code,
        summary: check.message_safe,
      })], async (tx, now) => {
        await tx.insertCheckpoint({
          checkpoint_id: newAiNativeId("chk"), task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id,
          attempt_id: ctx.attempt.attempt_id, kind: "TOOL_RESULT", tool_call_id: toolCallId,
          payload: { result, dispatched: false, ...egressFact(check) /* S8-B1 */ }, created_at: now,
        });
        return [];
      }, event.sequence);
      run.seen = event.sequence;
      if (!ok) return { kind: "CLOSED" };
      run.results.set(toolCallId, result);
      // S11-C2 (F11-04, BR-104): a revocation seen at this tool ends the model turn now; nothing more is read, dispatched or submitted.
      if (check.failure_code === "MEMBERSHIP_REVOKED") return this.revokedMidStream(ctx, run, "MEMBERSHIP_REVOKED");
      if (run.authorityRefused === check.failure_code) return this.revokedMidStream(ctx, run, check.failure_code); // A3-E
      return null;
    }

    // Checkpoint before the side effect, then announce the validated call.
    const requestCheckpointId = newAiNativeId("chk");
    const announced = await this.commit(ctx, [this.draft(ctx, "tool.call.requested", {
      tool_call_id: toolCallId,
      name: check.tool.name,
      effect_class: check.tool.effect_class,
      arguments_complete: true,
      checkpoint_id: requestCheckpointId,
      summary: check.tool.request_summary,
    })], async (tx, now) => {
      await tx.insertCheckpoint({
        checkpoint_id: requestCheckpointId, task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id, kind: "TOOL_REQUEST", tool_call_id: toolCallId,
        payload: { name: check.tool.name, arguments: check.arguments, request_key: requestKey }, created_at: now,
      });
      return [];
    }, event.sequence);
    run.seen = event.sequence;
    if (!announced || run.abort.signal.aborted) return { kind: "CLOSED" };

    let result: ToolResult;
    let summary: string | null;
    let card: AiNativeToolCard | null = null;
    const toolStartedAtMs = opsMonotonicMs(); // S11-C3 (BR-108)
    try {
      const output = await this.tools.execute(check.tool.name, check.arguments, {
        contextRevision: ctx.context.context_revision,
        manifest: ctx.context.manifest,
        pinnedRefs: ctx.context.pinned_refs,
        actorUserId: ctx.session.owner_user_id,
        workspaceId: ctx.session.workspace_id,
        nowUtcMs: this.clock.now(),
        signal: run.abort.signal,
        // S3-B1: identity of the live attempt for the persisting analysis tools.
        sessionId: ctx.session.session_id,
        taskId: ctx.task.task_id,
        taskKind: ctx.task.kind,
        turnId: ctx.agentTurn.turn_id,
        attemptId: ctx.attempt.attempt_id,
        toolCallId,
        evaluationScope: evaluationScopeOfPlan(ctx.attempt.context_plan), // S11-E1 (C1 leftover): the scope the plan recorded, for the evidence cache
      });
      summary = output.summary;
      // ANPI-CITATION-01: checkpoint the same bounded citation the provider sees.
      // No receipt mapping/argument repair; failed/denied/non-read tools stay unchanged.
      const content = check.tool.effect_class === "READ_AUTHORIZED"
        ? citedReadContent(output.content, output.truncated, output.card) : output.content;
      card = output.card ?? null;
      result = {
        schema_version: "ai_native.agent_bridge.tool_result.v1",
        turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id,
        tool_call_id: toolCallId,
        request_key: requestKey,
        operation_receipt_ref: requestCheckpointId,
        outcome: "SUCCEEDED",
        output: { kind: "INLINE_BOUNDED", content, artifact_ref: null, truncated: output.truncated, content_trust: "UNTRUSTED_TOOL_OUTPUT" },
      };
    } catch (error) {
      // NA-05: a typed refusal is DENIED, a typed failure keeps its code; anything else is TOOL_EXECUTION_FAILED.
      // S11-B2 (F7-07 / BR-58): an untyped upstream 502 / 503 service error keeps its code too.
      const typed = error instanceof ToolOutcomeError ? error : upstreamFailure(error);
      // S2: a typed read failure keeps its READ_RECEIPT (lane conflict and its lane_state) as the event card.
      if (error instanceof ToolReadFailure) card = error.receipt;
      summary = typed?.messageSafe ?? "The tool failed; no data was returned.";
      result = {
        schema_version: "ai_native.agent_bridge.tool_result.v1",
        turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id,
        tool_call_id: toolCallId,
        request_key: requestKey,
        operation_receipt_ref: requestCheckpointId,
        outcome: typed?.outcome ?? "FAILED",
        failure: { code: typed?.failureCode ?? "TOOL_EXECUTION_FAILED", message_safe: summary, retryable: false },
      };
    }
    // S11-C3 (BR-108): executor latency per tool and outcome (the commit after it is not counted).
    AI_NATIVE_OPS_METRICS.observe("tool_latency_ms", Math.max(0, opsMonotonicMs() - toolStartedAtMs), { tool: check.tool.name, outcome: result.outcome });
    const finished = await this.commit(ctx, [this.draft(ctx, "tool.call.completed", {
      tool_call_id: toolCallId,
      name: check.tool.name,
      outcome: result.outcome,
      operation_receipt_ref: requestCheckpointId,
      truncated: result.outcome === "SUCCEEDED" ? result.output.truncated : false,
      failure_code: result.outcome === "SUCCEEDED" ? null : result.failure.code,
      summary,
      ...(card ? { card } : {}),
    })], async (tx, now) => {
      await tx.insertCheckpoint({
        checkpoint_id: newAiNativeId("chk"), task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id, kind: "TOOL_RESULT", tool_call_id: toolCallId,
        payload: { result, dispatched: true, ...(card ? { card } : {}) }, created_at: now,
      });
      return [];
    });
    if (!finished) return { kind: "CLOSED" };
    run.results.set(toolCallId, result);
    return null;
  }

  /** Carry an earlier attempt's tool result into this attempt: same receipt, new attempt ids, nothing dispatched. */
  private async reuseToolResult(
    ctx: AttemptContext,
    run: LiveRun,
    event: Extract<BridgeEvent, { type: "tool.call.completed" }>,
    toolCallId: string,
    publicName: string,
    requestKey: string,
    earlierCheckpointId: string,
    earlier: ToolResult,
    earlierCard: unknown,
  ): Promise<StepOutcome | null> {
    const result = { ...earlier, turn_id: ctx.agentTurn.turn_id, attempt_id: ctx.attempt.attempt_id, tool_call_id: toolCallId, request_key: requestKey } as ToolResult;
    // The earlier attempt's evidence card (NA-05) travels with its receipt; a card that no longer parses is dropped, never repaired.
    // S2: a READ_RECEIPT card also travels with a FAILED receipt (lane conflict); an EVIDENCE card only with SUCCEEDED.
    const parsedCard = earlierCard === undefined ? null : AiNativeToolCardSchema.safeParse(earlierCard);
    const card = parsedCard?.success && (result.outcome === "SUCCEEDED" || parsedCard.data.kind === "READ_RECEIPT") ? parsedCard.data : null;
    const ok = await this.commit(ctx, [this.draft(ctx, "tool.call.completed", {
      tool_call_id: toolCallId,
      name: publicName,
      outcome: result.outcome,
      operation_receipt_ref: result.operation_receipt_ref,
      truncated: result.outcome === "SUCCEEDED" ? result.output.truncated : false,
      failure_code: result.outcome === "SUCCEEDED" ? null : result.failure.code,
      summary: "Reused the result of an earlier attempt; the tool did not run again.",
      ...(card ? { card } : {}),
    })], async (tx, now) => {
      await tx.insertCheckpoint({
        checkpoint_id: newAiNativeId("chk"), task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id, kind: "TOOL_RESULT", tool_call_id: toolCallId,
        payload: { result, dispatched: false, reused_checkpoint_id: earlierCheckpointId, ...(card ? { card } : {}) }, created_at: now,
      });
      return [];
    }, event.sequence);
    run.seen = event.sequence;
    if (!ok) return { kind: "CLOSED" };
    run.results.set(toolCallId, result);
    return null;
  }

  private async onInteraction(ctx: AttemptContext, run: LiveRun, event: Extract<BridgeEvent, { type: "interaction.requested" }>): Promise<StepOutcome | null> {
    const parsed = BridgeInteractionSchema.safeParse(event.payload);
    run.seen = event.sequence;
    if (!parsed.success) {
      // An interaction that could grant anything, or that the card contract cannot render, is refused.
      if (run.handle) await this.bridge.cancelModelTurn(run.handle, "POLICY").catch(() => null);
      await this.closeCancelled(ctx.attempt.attempt_id, { requested_by: "POLICY", provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, event.sequence, "INTERACTION_REFUSED_BY_POLICY");
      return { kind: "TERMINAL" };
    }
    // S11-C2 (F11-04, BR-104): a question card is a write in the owner's session; a non-member gets none and the model turn ends now.
    if (!(await this.ownerIsMember(ctx))) return this.revokedMidStream(ctx, run, "MEMBERSHIP_REVOKED");
    const card = parsed.data;
    const interactionId = newAiNativeId("int");
    let persisted: InteractionRow | null = null;
    const ok = await this.commit(ctx, [], async (tx, now) => {
      persisted = {
        interaction_id: interactionId,
        session_id: ctx.session.session_id,
        task_id: ctx.task.task_id,
        turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id,
        bridge_interaction_ref: card.interaction_id,
        revision: card.revision,
        context_revision: ctx.task.binding.context_revision,
        kind: card.kind === "clarification" ? "CLARIFICATION" : "SUGGESTION",
        status: "AWAITING_USER",
        card: { title: card.title, questions: card.questions },
        answer: null,
        answered_by: null,
        answered_at: null,
        created_at: now,
      };
      await tx.insertInteraction(persisted);
      await tx.insertCheckpoint({
        checkpoint_id: newAiNativeId("chk"), task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id, kind: "INTERACTION", tool_call_id: null,
        payload: { interaction_id: interactionId, revision: card.revision, phase: "REQUESTED" }, created_at: now,
      });
      return [this.draft(ctx, "interaction.requested", { interaction: toPublicInteraction(persisted) })];
    }, event.sequence);
    if (!ok) return { kind: "CLOSED" };
    run.interactionByBridgeRef.set(card.interaction_id, interactionId);
    return null;
  }

  private async onCompleted(ctx: AttemptContext, run: LiveRun, event: Extract<BridgeEvent, { type: "turn.completed" }>): Promise<StepOutcome> {
    const payload = event.payload;
    const notices = [...new Set(payload.notices)].filter((notice) =>
      notice === "CACHE_OPTION_REJECTED" || notice === "CACHE_UNAVAILABLE_CONTINUED" || notice === "USAGE_NOT_REPORTED");
    run.seen = event.sequence;
    if (payload.terminal_reason === "AWAITING_TOOL_RESULTS") {
      const results = payload.pending_tool_call_ids.map((id): ToolResult => run.results.get(id) ?? {
        schema_version: "ai_native.agent_bridge.tool_result.v1",
        turn_id: ctx.agentTurn.turn_id,
        attempt_id: ctx.attempt.attempt_id,
        tool_call_id: id,
        request_key: `${ctx.agentTurn.turn_id}:${ctx.attempt.attempt_id}:${id}`,
        operation_receipt_ref: null,
        outcome: "FAILED",
        failure: { code: "TOOL_CALL_NOT_SEEN", message_safe: "The tool call was not received complete; nothing was dispatched.", retryable: false },
      });
      const ok = await this.commit(ctx, [this.draft(ctx, "turn.completed", {
        terminal_reason: "AWAITING_TOOL_RESULTS", pending_interaction_id: null, notices,
      })], async (tx) => {
        await tx.updateAttempt(ctx.attempt.attempt_id, { status: "AWAITING_TOOL_RESULTS" });
        return [];
      }, event.sequence);
      return ok ? { kind: "AWAITING_TOOL_RESULTS", results } : { kind: "CLOSED" };
    }
    if (payload.terminal_reason === "AWAITING_INTERACTION") {
      const pending = payload.pending_interaction_id ? run.interactionByBridgeRef.get(payload.pending_interaction_id) ?? null : null;
      if (pending === null) {
        await this.fail(ctx, { ...failure("MALFORMED_TOOL_CALL", "The model waited for a question that was not received."), consumer_action: "NEW_ATTEMPT" }, event.sequence);
        return { kind: "TERMINAL" };
      }
      const ok = await this.commit(ctx, [this.draft(ctx, "turn.completed", {
        terminal_reason: "AWAITING_INTERACTION", pending_interaction_id: pending, notices,
      })], async (tx, now) => {
        await tx.updateAttempt(ctx.attempt.attempt_id, { status: "AWAITING_INTERACTION" });
        return this.moveTask(tx, ctx, "WAITING_INPUT", "AWAITING_USER_ANSWER", now);
      }, event.sequence);
      return ok ? { kind: "AWAITING_INTERACTION" } : { kind: "CLOSED" };
    }
    await this.commit(ctx, [this.draft(ctx, "turn.completed", {
      terminal_reason: payload.terminal_reason, pending_interaction_id: null, notices,
    })], async (tx, now) => {
      await tx.updateAttempt(ctx.attempt.attempt_id, { status: "COMPLETED", terminal_reason: payload.terminal_reason, ended_at: now });
      await tx.updateTurn(ctx.agentTurn.turn_id, { status: "COMPLETED", completed_at: now });
      // S3-B1 (DX-97): an analysis approval opened by a tool of this attempt keeps the task waiting for the user's answer.
      const approval = (await tx.awaitingInteractions(ctx.session.session_id))
        .some((row) => row.kind === "APPROVAL" && row.attempt_id === ctx.attempt.attempt_id);
      if (approval) return this.moveTask(tx, ctx, "WAITING_INPUT", "AWAITING_ANALYSIS_APPROVAL", now);
      return this.moveTask(tx, ctx, "COMPLETED", payload.terminal_reason === "END_TURN" ? null : payload.terminal_reason, now);
    }, event.sequence);
    return { kind: "TERMINAL" };
  }

  // ------------------------------------------------------------- text batch

  private async bufferText(ctx: AttemptContext, run: LiveRun, sequence: number, stepIndex: number, blockIndex: number, text: string): Promise<void> {
    const now = this.clock.now();
    if (run.buffer && (run.buffer.stepIndex !== stepIndex || run.buffer.blockIndex !== blockIndex)) await this.flush(ctx, run);
    if (run.buffer) {
      run.buffer.text += text;
      run.buffer.lastSequence = sequence;
    } else {
      run.buffer = { text, blockIndex, stepIndex, firstAt: now, lastSequence: sequence };
    }
    run.seen = sequence;
    if (run.buffer.text.length >= TEXT_FLUSH_CHARS || now - run.buffer.firstAt >= TEXT_FLUSH_MS) {
      await this.flush(ctx, run);
    } else if (!run.idleFlush) {
      // S12-P11 (D2): the 150 ms limit also holds while the stream is stalled (no next delta to check it); the flush is chained.
      const buffer = run.buffer;
      run.idleFlush = setTimeout(() => {
        run.idleFlush = null;
        if (run.buffer === buffer && !run.abort.signal.aborted) void this.flush(ctx, run).catch(() => undefined);
      }, TEXT_FLUSH_MS);
      run.idleFlush.unref?.();
    }
  }

  /** Persists the buffered text; flushes run one after another in call order (the drive loop and the idle timer share it). */
  private flush(ctx: AttemptContext, run: LiveRun): Promise<void> {
    if (run.idleFlush) {
      clearTimeout(run.idleFlush);
      run.idleFlush = null;
    }
    const buffer = run.buffer;
    run.buffer = null;
    const previous = run.flushChain ?? Promise.resolve();
    if (!buffer) return previous;
    const next = previous.then(() => this.commitText(ctx, buffer));
    run.flushChain = next.catch(() => undefined);
    return next;
  }

  private async commitText(ctx: AttemptContext, buffer: NonNullable<LiveRun["buffer"]>): Promise<void> {
    const chunks: string[] = [];
    for (let index = 0; index < buffer.text.length; index += TEXT_EVENT_MAX_CHARS) chunks.push(buffer.text.slice(index, index + TEXT_EVENT_MAX_CHARS));
    await this.commit(ctx, chunks.map((chunk) => this.draft(ctx, "text.delta", {
      step_index: buffer.stepIndex, block_index: buffer.blockIndex, text: chunk,
    })), async (tx) => {
      const turn = await tx.getTurn(ctx.agentTurn.turn_id);
      const current = turn?.text ?? "";
      if (current.length < MAXIMUM_TURN_TEXT) {
        await tx.updateTurn(ctx.agentTurn.turn_id, { text: (current + buffer.text).slice(0, MAXIMUM_TURN_TEXT) });
      }
      return [];
    }, buffer.lastSequence);
  }

  // --------------------------------------------------------------- closing

  /**
   * A failed attempt (DX-47): the task waits for input (retry or a new
   * message) when the failure is recoverable, and is FAILED only when it is
   * not. `state_reason` is the failure code itself (B8: never prefixed twice).
   */
  private async fail(ctx: AttemptContext, payload: FailurePayload, sequence?: number): Promise<void> {
    await this.commit(ctx, [this.draft(ctx, "turn.failed", payload)], async (tx, now) => {
      await tx.updateAttempt(ctx.attempt.attempt_id, { status: "FAILED", terminal_reason: payload.code, ended_at: now });
      await tx.updateTurn(ctx.agentTurn.turn_id, { status: "FAILED", completed_at: now });
      return this.moveTask(tx, ctx, isRecoverableFailure(payload) ? "WAITING_INPUT" : "FAILED", payload.code, now);
    }, sequence);
  }

  private async closeCancelled(
    attemptId: string,
    payload: { requested_by: TurnCancelledPayloadV1["requested_by"]; provider_stop: TurnCancelledPayloadV1["provider_stop"]; quantbt_effect: "NONE_MODEL_TURN_ONLY" },
    sequence?: number,
    reason = "MODEL_TURN_CANCELLED",
  ): Promise<void> {
    const ctx = await this.load(attemptId);
    if (!ctx) return;
    await this.commit(ctx, [this.draft(ctx, "turn.cancelled", payload)], async (tx, now) => {
      await tx.updateAttempt(attemptId, { status: "CANCELLED", terminal_reason: `CANCELLED_BY_${payload.requested_by}`, ended_at: now });
      await tx.updateTurn(ctx.agentTurn.turn_id, { status: "CANCELLED", completed_at: now });
      const awaiting = await tx.awaitingInteractions(ctx.session.session_id);
      for (const row of awaiting.filter((item) => item.attempt_id === attemptId)) {
        await tx.updateInteraction(row.interaction_id, { status: "SUPERSEDED" });
      }
      return this.moveTask(tx, ctx, "STOPPED", reason, now);
    }, sequence, true);
  }

  /** Task axis move with its `task.state_changed` event; a STOPPED task never moves again. */
  private async moveTask(tx: AiNativeTx, ctx: AttemptContext, to: AiNativeTaskState, reason: string | null, now: number): Promise<EventDraft[]> {
    const task = await tx.getTask(ctx.task.task_id);
    if (!task || task.state === to || TERMINAL_TASK.has(task.state)) return [];
    await tx.updateTask(task.task_id, {
      state: to,
      state_reason: reason,
      updated_at: now,
      ...(to === "STOPPED" ? { stopped_at: now } : {}),
    });
    return [this.draft(ctx, "task.state_changed", { task_id: task.task_id, from: task.state, to, reason_code: reason })];
  }

  // --------------------------------------------------------------- helpers

  /**
   * One short transaction: lock the session, refuse if the attempt is closed
   * (or the task stopped, unless closing), apply, append events, advance the
   * persisted bridge cursor. Publishes after commit. False = closed.
   */
  private async commit(
    ctx: AttemptContext,
    drafts: EventDraft[],
    apply: (tx: AiNativeTx, now: number) => Promise<EventDraft[]>,
    sequence?: number,
    closing = false,
  ): Promise<boolean> {
    const now = this.clock.now();
    const events = await this.store.withSystem(async (tx) => {
      const session = await tx.lockSession(ctx.session.session_id);
      const attempt = await tx.getAttempt(ctx.attempt.attempt_id);
      const task = await tx.getTask(ctx.task.task_id);
      if (!session || !attempt || !task || TERMINAL_ATTEMPT_STATUSES.has(attempt.status)) return null;
      if (!closing && task.state === "STOPPED") return null;
      const extra = await apply(tx, now);
      if (sequence !== undefined && sequence > attempt.bridge_last_sequence) {
        await tx.updateAttempt(attempt.attempt_id, { bridge_last_sequence: sequence });
      }
      const appended = await tx.appendEvents(ctx.session.session_id, [...drafts, ...extra], now);
      // S2-B3 (DX-81, V11 §17.6): a persisted card is an exposure, ledgered in this same transaction.
      await recordExposures(tx, ctx.session, appended, now);
      return appended;
    });
    if (events === null) return false;
    this.fanout.publish(ctx.session.session_id, events.map(toPublicEvent));
    return true;
  }

  private draft(ctx: AttemptContext, type: EventDraft["type"], payload: object): EventDraft {
    return { task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id, attempt_id: ctx.attempt.attempt_id, type, payload: payload as Record<string, unknown> };
  }

  private handleOf(ctx: AttemptContext): TurnHandle {
    return { turnId: ctx.agentTurn.turn_id, attemptId: ctx.attempt.attempt_id, requestKey: ctx.attempt.request_key };
  }

  private async load(attemptId: string): Promise<AttemptContext | null> {
    if (!attemptId) return null;
    return this.store.withSystem(async (tx) => {
      const attempt = await tx.getAttempt(attemptId);
      const agentTurn = attempt ? await tx.getTurn(attempt.turn_id) : null;
      const task = agentTurn ? await tx.getTask(agentTurn.task_id) : null;
      const session = task ? await tx.getSession(task.session_id) : null;
      const context = session && task ? await tx.getContext(session.session_id, task.binding.context_revision) : null;
      if (!attempt || !agentTurn || !task || !session || !context) return null;
      return { attempt, agentTurn, task, session, context };
    });
  }

  private async selectProfile(ctx: AttemptContext): Promise<{ capabilities: Capabilities; profile: BridgeModelProfileV1 } | null> {
    // S11-B2 (A: §7.3): without the provider hooks a lost membership also cancels the model turn (POLICY) before anything is sent, like DX-239 c.
    if (!(await this.memberOrCancel(ctx, null))) return null;
    let capabilities: Capabilities;
    try {
      capabilities = await this.bridge.getCapabilities({ connectionRef: "default", actorContextRef: actorContextRef(ctx.session) });
    } catch {
      await this.fail(ctx, { ...failure("PROVIDER_UNAVAILABLE", "No AI provider is connected for this workspace; nothing was sent."), retryable: false, consumer_action: "NONE" });
      return null;
    }
    const connection = capabilities.connections.find((item) => item.state === "CONNECTED");
    const profile = connection
      ? capabilities.model_profiles.find((item) => item.runtime_label !== "NOT_ENABLED"
        && item.auth_mode === connection.auth_mode && item.billing_mode === connection.billing_mode)
      : undefined;
    if (!connection || !profile) {
      await this.fail(ctx, { ...failure("CAPABILITY_UNSUPPORTED", "No enabled model profile is available; nothing was sent."), retryable: false, consumer_action: "NONE" });
      return null;
    }
    return { capabilities: { ...capabilities, connections: [connection] }, profile };
  }

  private request(ctx: AttemptContext, capabilities: Capabilities, profile: BridgeModelProfileV1, /* S8-B1 (DX-237) */ actorContext?: string): BridgeRequest {
    const plan = ctx.attempt.context_plan as { plan?: BridgeRequest["context_delivery_plan"]; fixture?: string | null } | null;
    const fixture = typeof plan?.fixture === "string" && /^[a-z_]{3,32}$/.test(plan.fixture) ? plan.fixture : null;
    // S7-B2-F1 (BR-91): a plan compiled under FEATURE_AI_NATIVE_CONTEXT_V1 (layout v1, a recorded tool subset) sends the
    // pack and tool catalog refs it carries; any other plan sends the ANX-01 constants byte for byte.
    const v1 = plan?.plan && plan.plan.prompt_layout_version === PROMPT_LAYOUT_VERSION_V1 && recordedToolSubset(ctx.attempt.context_plan) ? plan.plan : null;
    const catalogRef = v1?.blocks.find((block) => block.kind === "TRUSTED_RUNTIME_REFERENCE" && block.ref.startsWith("tool_catalog:"))?.ref;
    return {
      schema_version: "ai_native.agent_bridge.request.v1",
      task_id: ctx.task.task_id,
      turn_id: ctx.agentTurn.turn_id,
      attempt_id: ctx.attempt.attempt_id,
      request_key: ctx.attempt.request_key,
      actor_context_ref: actorContext ?? actorContextRef(ctx.session),
      connection_ref: capabilities.connections[0].connection_ref,
      model_profile_ref: profile.model_profile_ref,
      instruction_pack_ref: v1?.instruction_pack_ref ?? CORE_POLICY_PACK.ref,
      context_manifest_ref: ctx.task.binding.context_manifest_id,
      message_bundle_ref: `message_bundle:${ctx.agentTurn.turn_id}${fixture ? `:fixture.${fixture}` : ""}`,
      tool_catalog_ref: catalogRef ?? "tool_catalog:anx01",
      budget_ref: v1 ? resolveBudgetRef(ctx.attempt.context_plan).ref : ANX01_BUDGET_REF, // S11-K1 (audit 5.3): the recorded authority ref of a v1 plan
      policy_revision: capabilities.policy_revision,
      ...(capabilities.contract.accepts_context_delivery_plan && plan?.plan ? { context_delivery_plan: plan.plan } : {}),
    };
  }

  // ------------------------------------------------------------ S8-B1 (DX-236…DX-239)

  /** Provider selection, binding and egress before any bridge call; a refusal fails (or, for a continuation, cancels POLICY) typed. */
  private async prepareProvider(ctx: AttemptContext, run: LiveRun, phase: PreparePhase): Promise<PreparedProvider | null> {
    const outcome = await (this.provider as AiNativeProviderGateway).prepare({ session: ctx.session, attempt: ctx.attempt }, phase).catch(() => null);
    if (outcome === null) {
      await this.fail(ctx, { ...failure("PROVIDER_UNAVAILABLE", "The AI provider could not be prepared; nothing was sent."), retryable: false, consumer_action: "NONE" });
      return null;
    }
    if (outcome.ok) {
      run.provider = outcome;
      return outcome;
    }
    if (outcome.cancel) {
      // HF-V1-15, H:647: nothing more is submitted; the model turn is cancelled by policy and the reason is typed on the task.
      const handle = run.handle ?? (ctx.attempt.status !== "PENDING" ? this.handleOf(ctx) : null);
      if (handle) await this.bridge.cancelModelTurn(handle, "POLICY").catch(() => null);
      await this.closeCancelled(ctx.attempt.attempt_id, { requested_by: "POLICY", provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, undefined, outcome.reason);
      return null;
    }
    await this.fail(ctx, outcome.failure);
    return null;
  }

  /** DX-239 b: a tool whose class is not admitted for the bound profile is refused DENIED before it runs. */
  private async egressCheck(run: LiveRun, check: ToolCheck): Promise<ToolCheck> {
    if (!check.ok || !run.provider || !this.provider?.enabled()) return check;
    const verdict = await this.provider.checkTool(run.provider.binding, run.provider.rules, check.tool.name, run.provider.profile /* S11-C2 (BR-97) */);
    if (verdict.ok) return check;
    const refused: ToolCheck & { egress?: { data_class: string; code: string; model_profile_ref: string } } = {
      ok: false, outcome: "DENIED", failure_code: verdict.code, message_safe: verdict.message_safe,
      ...(verdict.dataClass ? { egress: { data_class: verdict.dataClass, code: verdict.code, model_profile_ref: run.provider.binding.model_profile_ref } } : {}),
    };
    return refused;
  }

  // ------------------------------------------------------------ S11-B2 (F14-02)

  /**
   * The policy gate of one model tool call on this attempt, the same for a
   * fresh call and a retry's reuse: the session owner is still a member
   * (A: §7.3, revocation blocks a new tool or write), `checkToolCall` with the
   * task kind (v0 attempts included), the recorded subset, then the flags.
   */
  private async gate(ctx: AttemptContext, call: Extract<BridgeEvent, { type: "tool.call.completed" }>["payload"], run?: LiveRun): Promise<ToolCheck> {
    if (!(await this.ownerIsMember(ctx))) {
      return { ok: false, outcome: "DENIED", failure_code: "MEMBERSHIP_REVOKED", message_safe: "The session owner is no longer a member of this workspace; nothing was dispatched." };
    }
    // A3-E (A3 §10.2): the Portal session (or grant) this work acts under still holds; a refusal ends the model turn after this call.
    const refused = run ? await this.authorityRefusalOf(ctx, run, "TOOL") : null;
    if (refused !== null && run) {
      run.authorityRefused = refused;
      return { ok: false, outcome: "DENIED", failure_code: refused, message_safe: "Your Portal session for this work has ended; sign in again and resend. Nothing was dispatched." };
    }
    const flagged = checkToolFlags(checkAttemptSubset(checkToolCall(call, ctx.task.binding.mode, ctx.task.kind ?? null), ctx.attempt.context_plan), this.flags);
    return checkToolSideEffect(flagged, this.flags as Readonly<Record<string, unknown>> | null); // S11-K2 (A: 7.3c, BR-21)
  }

  /** The session owner is still a member of the session's workspace (read now, never cached). */
  private ownerIsMember(ctx: AttemptContext): Promise<boolean> {
    return this.store.withSystem((tx) => tx.isMember(ctx.session.workspace_id, ctx.session.owner_user_id));
  }

  /**
   * Without the provider hooks (which re-check membership in DX-239 c), the
   * same rule before a start, resume, continuation or tool-result submission:
   * a lost membership cancels the model turn by policy and nothing is sent.
   */
  private async memberOrCancel(ctx: AttemptContext, run: LiveRun | null): Promise<boolean> {
    if (await this.ownerIsMember(ctx)) return true;
    const handle = run?.handle ?? (ctx.attempt.status !== "PENDING" ? this.handleOf(ctx) : null);
    if (handle) await this.bridge.cancelModelTurn(handle, "POLICY").catch(() => null);
    await this.closeCancelled(ctx.attempt.attempt_id, { requested_by: "POLICY", provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, undefined, "MEMBERSHIP_REVOKED");
    return false;
  }

  // ------------------------------------------------------------ A3-E (A3 §10.1–§10.2, DX-436 (1))

  /**
   * Why this work may not start new `scope` work now, or null: its binding (outbox row, else attempt) against the Portal facts read
   * now. Unwired reader → null (old wirings). A missing binding or an unreadable fact refuses (fail-closed): account active is not
   * a session, and nothing is upgraded from the session owner's id.
   */
  private async authorityRefusalOf(ctx: AttemptContext, run: LiveRun, scope: AiNativeAuthorityScope): Promise<string | null> {
    if (!this.authority) return null;
    const binding = run.authority ?? null;
    if (binding === null) return "AUTHORITY_UNBOUND";
    let facts;
    try {
      facts = await this.authority.facts(binding);
    } catch {
      return "AUTHORITY_FACTS_UNAVAILABLE";
    }
    return authorityRefusal(binding, facts, scope, this.clock.now(), { actorUserId: ctx.session.owner_user_id, workspaceId: ctx.session.workspace_id });
  }

  /** Before anything is sent to the provider: a refused binding cancels the model turn by policy with its reason (never a run effect). */
  private async authorityOrCancel(ctx: AttemptContext, run: LiveRun, scope: AiNativeAuthorityScope): Promise<boolean> {
    const refused = await this.authorityRefusalOf(ctx, run, scope);
    if (refused === null) return true;
    const handle = run.handle ?? (ctx.attempt.status !== "PENDING" ? this.handleOf(ctx) : null);
    if (handle) await this.bridge.cancelModelTurn(handle, "POLICY").catch(() => null);
    await this.closeCancelled(ctx.attempt.attempt_id, { requested_by: "POLICY", provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, undefined, refused);
    return false;
  }

  // ------------------------------------------------------------ S11-C2 (F11-04, BR-104, BR-97, A: §5.4)

  private noteResultTool(run: LiveRun, toolCallId: string, name: string): void {
    (run.resultTools ??= new Map()).set(toolCallId, name);
  }

  /**
   * A revocation seen between events: the model turn is cancelled by policy with the typed reason, nothing more is read from this
   * step, and nothing is dispatched or submitted. A lost membership also drops the actor's capability caches on every instance.
   */
  private async revokedMidStream(ctx: AttemptContext, run: LiveRun, reason: "MEMBERSHIP_REVOKED" | "EGRESS_CONSENT_REQUIRED" | "EGRESS_POLICY_DENIED" | /* A3-E */ string): Promise<StepOutcome> {
    if (reason === "MEMBERSHIP_REVOKED" && this.provider?.enabled()) await this.provider.noteMembershipRevoked(ctx.session, ctx.attempt.attempt_id).catch(() => undefined);
    if (run.handle) await this.bridge.cancelModelTurn(run.handle, "POLICY").catch(() => null);
    await this.closeCancelled(ctx.attempt.attempt_id, { requested_by: "POLICY", provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, undefined, reason);
    return { kind: "TERMINAL" };
  }

  /**
   * BR-97 / BR-104: tool output is content of its tool's class. Before results leave (provider hooks on), every SUCCEEDED result's
   * class is checked again under the current policy and consents; a refusal cancels the model turn by policy, nothing submitted.
   */
  private async resultsMayLeave(ctx: AttemptContext, run: LiveRun, results: readonly ToolResult[]): Promise<boolean> {
    if (!this.provider?.enabled() || !run.provider) return true;
    const names = results.filter((result) => result.outcome === "SUCCEEDED")
      .map((result) => run.resultTools?.get(result.tool_call_id) ?? null)
      .filter((name): name is string => name !== null);
    if (names.length === 0) return true;
    const verdict = await this.provider.checkResults(run.provider.binding, run.provider.rules, run.provider.profile, names);
    if (verdict.ok) return true;
    await this.revokedMidStream(ctx, run, verdict.code === "EGRESS_CONSENT_REQUIRED" ? "EGRESS_CONSENT_REQUIRED" : "EGRESS_POLICY_DENIED");
    return false;
  }
}

/** S11-B2 (F7-07 / BR-58): an untyped upstream 502 / 503 service error as a typed tool failure with its own code, else null. */
function upstreamFailure(error: unknown): ToolOutcomeError | null {
  return error instanceof AiNativeError && (error.status === 502 || error.status === 503) ? new ToolFailure(error.code, error.message.slice(0, 500)) : null;
}

/** S8-B1 (DX-239 b): the egress fact of a tool-time refusal, kept on its TOOL_RESULT checkpoint for the provider axis; {} otherwise. */
function egressFact(check: ToolCheck): Record<string, unknown> {
  const egress = (check as { egress?: unknown }).egress;
  return egress ? { egress } : {};
}

function actorContextRef(session: SessionRow): string {
  return `actor_context:${session.session_id}`;
}

/** Consumer actions after which the reader can still act in this task: retry, wait, reconcile or shrink. */
const RECOVERABLE_ACTIONS: ReadonlySet<FailurePayload["consumer_action"]> = new Set([
  "RETRY_SAME_ATTEMPT",
  "RECONCILE_RECEIPTS_FIRST",
  "NEW_ATTEMPT",
  "WAIT_USER",
  "SHRINK_CONTEXT",
]);

/**
 * DX-47: recoverable = the bridge marked it retryable or names an action the
 * reader can take in this task. `NONE` (no profile, mode refused) and
 * `RECONNECT_CONNECTION` (access revoked, an operator fix) are not.
 */
export function isRecoverableFailure(payload: Pick<FailurePayload, "retryable" | "consumer_action">): boolean {
  return payload.retryable || RECOVERABLE_ACTIONS.has(payload.consumer_action);
}

function failure(code: FailurePayload["code"], message: string): FailurePayload {
  return { code, retryable: code === "PROVIDER_UNAVAILABLE", consumer_action: code === "PROVIDER_UNAVAILABLE" ? "NEW_ATTEMPT" : "NONE", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: message };
}

function fromBridgeError(error: BridgeErrorV1): FailurePayload {
  return {
    code: error.code,
    retryable: error.retryable,
    consumer_action: error.consumer_action,
    side_effect_state: error.side_effect_state,
    retry_after_seconds: error.retry_after_seconds ?? null,
    message_safe: (error.message_safe || "The AI provider failed.").slice(0, 500),
  };
}
