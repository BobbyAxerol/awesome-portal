/**
 * S12 P3 · the configured provider test adapter (A2 §12.1, §12.5).
 *
 * An `AgentBridgePort` that replaces model inference and nothing else. It is
 * bound by configuration only (`AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER`,
 * see `index.ts`) into the same `AI_NATIVE_PROVIDER_ADAPTER` slot a native
 * adapter uses, so `providerBridge` wraps it in the same `ValidatingBridge`
 * (origin ADAPTER) and every capability document, event, usage receipt,
 * interaction and error passes the same schemas, sequence and terminal
 * rules; the provider hooks bind the attempt (actor context ref, connection
 * ref, egress) exactly as for a native adapter.
 *
 * Like an in-process native adapter it receives refs only (`request.v1`) and
 * pulls the materialized content through the content port at every start,
 * continuation and resume (CI-13). The scenario it plays is "inferred" from
 * what it pulled, never from a private channel: a `scenario:<name> k=v …`
 * directive in the current user message (the test-adapter prompt), else the
 * server-composed review text of a REVIEW task, else `general`. Each step of
 * a scenario is computed from the latest pull, so a later step can use what an
 * earlier tool returned (the tool output is read as UNTRUSTED data, as a
 * model would read it).
 *
 * Script items are the S11-C2 vocabulary (`provider/conformance/test-adapter`):
 * a model event (ids, sequence, step index and time filled in), a raw document
 * (yielded as written, so a broken event reaches the boundary), a cut (the
 * stream is lost; after `resumeTurn` the last N delivered events are replayed
 * byte for byte), a marker (a world action of the test, never of the adapter),
 * a hang (the stream waits for Stop), a hold (the stream waits for a release
 * played by any later turn of this adapter, or for Stop: a window for a world
 * action of the test, no timer) and late items (after a terminal event).
 *
 * What it never does: run a tool, read or write a store or the database, call
 * a domain service, open a socket or reach a network, read a secret or an
 * environment variable, or present scripted output as a real model or a real
 * QuantBT result (profile TEST_ADAPTER, usage schema `test_adapter.usage.v1`,
 * cost UNKNOWN). It makes no claim about model quality.
 */

import type {
  AgentBridgePort,
  BridgeEvent,
  BridgeRequest,
  CancelOutcome,
  CancelReason,
  Capabilities,
  CapabilitiesQuery,
  InteractionResult,
  ResumeTurnRequest,
  StreamTurnOptions,
  SubmitAck,
  ToolResult,
  TurnHandle,
  TurnStatus,
} from "../bridge/contract";
import { BridgeStreamLostError, BridgeUnavailableError } from "../bridge/port";
import type { AiNativeContextRef } from "../session.contract";
import { pullContent, type AiNativeContentPullPort, type ContentPullOutcome } from "../provider/content-port";
import type { AiNativeContextMaterialization } from "../provider/materializer.contract";
import type { ScriptEventType, ScriptItem as KitScriptItem } from "../provider/conformance/test-adapter";
import { providerRequestRef } from "../provider/conformance/test-adapter";
import {
  scriptedAdapterCapabilities,
  TEST_ADAPTER_BRIDGE_VERSION,
  TEST_ADAPTER_CAPABILITY_REVISION,
  TEST_ADAPTER_PROFILE_REF,
} from "./capabilities";

/** The kit's vocabulary plus this adapter's hold / release (S12-P23): a stream parked on `hold` goes on when a turn plays `release` with the same key, or ends on Stop. */
export type ScriptItem = KitScriptItem | { hold: string } | { release: string };

/** The fourteen agent action groups of A2 §12.2 (qualification labels, not a product enum). */
export const AGENT_ACTION_GROUPS = [
  "GENERAL_DISCUSSION",
  "READ_CONTEXT",
  "DIAGNOSE",
  "QUESTION",
  "SUGGESTIONS",
  "ANALYSIS",
  "AUTHORING",
  "EXPERIMENT",
  "BATCH",
  "EVIDENCE_REVIEW",
  "MEMORY",
  "CONTROL",
  "ERROR_PROTOCOL",
  "USAGE",
] as const;
export type AgentActionGroup = (typeof AGENT_ACTION_GROUPS)[number];

/** One tool exchange of this attempt as the model reads it from the pull (output is untrusted text). */
export interface PulledToolResult {
  tool_call_id: string;
  outcome: string;
  /** The inline output text (SUCCEEDED), null otherwise. */
  content: string | null;
  failure_code: string | null;
}

/** What a scenario step sees: only what the adapter pulled or was handed by the gateway. */
export interface ScenarioStepInput {
  scenario: string;
  /** The directive's `key=value` arguments (strings, verbatim). */
  args: Readonly<Record<string, string>>;
  /** 0 at the start of an attempt, +1 after every submission the gateway made. */
  step: number;
  /** 0 for the first attempt of this turn, 1 for its first retry, … */
  attempt: number;
  /** Resumes of a lost stream this attempt has seen so far. */
  resumes: number;
  turnId: string;
  attemptId: string;
  taskId: string;
  /** The current user message (the review text for a REVIEW task). */
  userText: string;
  /** The pinned refs of the pinned manifest block (empty when none). */
  pinned: AiNativeContextRef[];
  /** The tool names offered in this attempt's recorded subset. */
  offeredTools: string[];
  /** This attempt's tool results, pull order. */
  toolResults: PulledToolResult[];
  /** The last interaction result the gateway submitted, if the previous step waited for one. */
  interaction: InteractionResult | null;
  /** S12-P25 (QF-GW-38): the bridge calls this adapter took for an attempt, in order. The cell has no row for a bridge call; `bridge_probe` states them. */
  bridgeCalls: (attemptId: string) => readonly BridgeCallNote[];
  /** The full latest materialization (blocks, messages, tools). */
  content: AiNativeContextMaterialization;
}

export interface BridgeCallNote {
  call: string;
  at_utc_ms: number;
}

export interface TestAdapterScenario {
  name: string;
  group: AgentActionGroup;
  /** One line for AGENT_ACTION_QUALIFICATION.md. */
  summary: string;
  /** `startTurn` refuses as a provider outage would (typed PROVIDER_UNAVAILABLE upstream) for these attempts. */
  unavailable?: (attempt: number) => boolean;
  /** The items of one step; a step ends with `turn.completed` (AWAITING_* opens the next step) or a terminal event. */
  step(input: ScenarioStepInput): ScriptItem[];
}

/** Selection input: what the adapter pulled at the start of the attempt. */
export interface ScenarioSelectionInput {
  userText: string;
  pinned: AiNativeContextRef[];
  offeredTools: string[];
  attempt: number;
}

export interface ScriptedTestAdapterOptions {
  /** The content pull port (`AI_NATIVE_CONTEXT_MATERIALIZER`), resolved lazily per call. */
  pull: () => AiNativeContentPullPort | null;
  /** The scenario library (name → scenario). */
  scenarios: ReadonlyMap<string, TestAdapterScenario>;
  /** Test hook: choose a scenario (`name` or `name k=v …`) before the directive (null = no override). Never set by the module. */
  select?: (input: ScenarioSelectionInput) => string | null;
  /** Test hook: world actions between events (a scenario test's callback; never the adapter's). */
  onMarker?: (name: string, input: { turnId: string; attemptId: string; taskId: string }) => Promise<void> | void;
  /** Test hook: mutate the capability document (another loop mode, a REAL profile, …). */
  capabilities?: (doc: Capabilities) => Capabilities;
}

/** `scenario:<name>` then optional `key=value` tokens, anywhere in the user message. */
const DIRECTIVE = /(?:^|\s)scenario:([a-z][a-z0-9_]{1,47})((?:[ \t]+[a-z][a-z0-9_]{0,31}=[A-Za-z0-9_.:@-]{1,200})*)/;
const REVIEW_TEXT = /^(Request review|Retry review \(attempt \d+\))(?: · |$)/;
/* S12-P20 (QF-02-26): the sentence 02's Regenerate on the head sends; it carries no directive, so the text selects the scenario. */
const REGENERATE_TEXT = /^Regenerate the source change (pp_[a-z2-7]{20}) on the current head (dr_[a-z2-7]{20})\.$/;
export const REGENERATE_SCENARIO = "authoring_regenerate";
export const DEFAULT_SCENARIO = "general";
export const REVIEW_SCENARIO = "review_submit";
const TERMINAL_OPEN = new Set(["AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION"]);
const BASE_TIME_MS = Date.UTC(2026, 9, 28, 9, 0, 0);

/** The directive of a user message: scenario name and arguments, or null. */
export function parseScenarioDirective(text: string): { name: string; args: Record<string, string> } | null {
  const match = DIRECTIVE.exec(text);
  if (!match) return null;
  const args: Record<string, string> = {};
  for (const token of (match[2] ?? "").trim().split(/[ \t]+/).filter(Boolean)) {
    const at = token.indexOf("=");
    args[token.slice(0, at)] = token.slice(at + 1);
  }
  return { name: match[1]!, args };
}

/** The pinned refs of a materialization (the pinned manifest block renders `{ manifest, pinned_refs, mode }`). */
export function pinnedRefsOf(content: AiNativeContextMaterialization): AiNativeContextRef[] {
  for (const block of content.blocks) {
    if (!block.content.includes("\"pinned_refs\"")) continue;
    try {
      const parsed = JSON.parse(block.content) as { pinned_refs?: unknown };
      if (Array.isArray(parsed.pinned_refs)) {
        return parsed.pinned_refs.filter((ref): ref is AiNativeContextRef =>
          typeof ref === "object" && ref !== null && typeof (ref as { ref_kind?: unknown }).ref_kind === "string" && typeof (ref as { ref?: unknown }).ref === "string");
      }
    } catch {
      // not the manifest block
    }
  }
  return [];
}

/** This attempt's tool results as the model reads them (the TOOL_RESULT messages, untrusted). */
export function toolResultsOf(content: AiNativeContextMaterialization): PulledToolResult[] {
  return content.messages.filter((message) => message.role === "TOOL_RESULT").map((message) => {
    let parsed: { outcome?: unknown; output?: { content?: unknown }; failure?: { code?: unknown } } = {};
    try {
      parsed = JSON.parse(message.content) as typeof parsed;
    } catch {
      // an unparsable result stays opaque
    }
    return {
      tool_call_id: message.tool_call_id ?? "",
      outcome: typeof parsed.outcome === "string" ? parsed.outcome : "UNKNOWN",
      content: typeof parsed.output?.content === "string" ? parsed.output.content : null,
      failure_code: typeof parsed.failure?.code === "string" ? parsed.failure.code : null,
    };
  });
}

function userTextOf(content: AiNativeContextMaterialization): string {
  const users = content.messages.filter((message) => message.role === "USER");
  return users.at(-1)?.content ?? "";
}

interface TurnState {
  request: BridgeRequest;
  handle: TurnHandle;
  scenario: TestAdapterScenario;
  args: Record<string, string>;
  attempt: number;
  resumes: number;
  step: number;
  items: ScriptItem[];
  position: number;
  sequence: number;
  delivered: BridgeEvent[];
  lost: { replay: number } | null;
  replay: BridgeEvent[];
  terminal: boolean;
  cancelled: boolean;
  submittedKeys: Set<string>;
  status: TurnStatus["state"];
  continuation: "NONE" | "TOOL_RESULTS" | "INTERACTION_RESULT";
  interaction: InteractionResult | null;
}

/** A selection the adapter made (observation for the tests and the qualification report; read-only). */
export interface ScenarioSelection {
  request_key: string;
  scenario: string;
  via: "SELECT_HOOK" | "DIRECTIVE" | "REVIEW_TEXT" | "REGENERATE_TEXT" | "DEFAULT" | "PULL_REFUSED";
  attempt: number;
}

export class ScriptedTestAdapter implements AgentBridgePort {
  readonly runtimeLabel = "TEST_ADAPTER" as const;
  /** Every port call, in order (observation only). */
  readonly calls: string[] = [];
  readonly selections: ScenarioSelection[] = [];
  readonly pulls: ContentPullOutcome[] = [];
  readonly submittedTools: ToolResult[][] = [];
  readonly submittedInteractions: InteractionResult[] = [];
  readonly cancels: CancelReason[] = [];
  private readonly turns = new Map<string, TurnState>();
  private readonly attemptsByTurn = new Map<string, number>();
  private readonly holds = new Map<string, Set<() => void>>();
  private readonly callsByAttempt = new Map<string, BridgeCallNote[]>();

  constructor(private readonly options: ScriptedTestAdapterOptions) {}

  /** Bridge calls without capability reads. */
  turnCalls(): string[] {
    return this.calls.filter((call) => call !== "getCapabilities");
  }

  /** The bridge calls of one attempt, in order (observation only). */
  callsOf(attemptId: string): readonly BridgeCallNote[] {
    return this.callsByAttempt.get(attemptId) ?? [];
  }

  /** The keys streams are parked on now (observation only). */
  holding(): string[] {
    return [...this.holds.keys()];
  }

  async getCapabilities(_query: CapabilitiesQuery): Promise<Capabilities> {
    this.calls.push("getCapabilities");
    const doc = scriptedAdapterCapabilities();
    return this.options.capabilities ? this.options.capabilities(doc) : doc;
  }

  async startTurn(request: BridgeRequest): Promise<TurnHandle> {
    this.noteCall("startTurn", request.attempt_id);
    const handle: TurnHandle = { turnId: request.turn_id, attemptId: request.attempt_id, requestKey: request.request_key };
    if (this.turns.has(request.request_key)) return handle;
    const attempt = this.attemptsByTurn.get(request.turn_id) ?? 0;
    this.attemptsByTurn.set(request.turn_id, attempt + 1);
    const pulled = await this.pull(request);
    const failed: TestAdapterScenario = { name: "pull_refused", group: "ERROR_PROTOCOL", summary: "pull refused", step: () => [] };
    let scenario = failed;
    let args: Record<string, string> = {};
    let via: ScenarioSelection["via"] = "PULL_REFUSED";
    if (pulled.ok) {
      const userText = userTextOf(pulled.content);
      const selection = { userText, pinned: pinnedRefsOf(pulled.content), offeredTools: pulled.content.tools.map((tool) => tool.name), attempt };
      const hookedText = this.options.select?.(selection) ?? null;
      const hookedDirective = hookedText ? parseScenarioDirective(`scenario:${hookedText}`) : null;
      const hooked = hookedDirective?.name ?? hookedText;
      const directive = parseScenarioDirective(userText);
      const regenerate = REGENERATE_TEXT.exec(userText);
      const name = hooked ?? (directive && this.options.scenarios.has(directive.name) ? directive.name : null)
        ?? (REVIEW_TEXT.test(userText) ? REVIEW_SCENARIO : regenerate && this.options.scenarios.has(REGENERATE_SCENARIO) ? REGENERATE_SCENARIO : DEFAULT_SCENARIO);
      via = hooked ? "SELECT_HOOK" : directive && name === directive.name ? "DIRECTIVE" : name === REVIEW_SCENARIO ? "REVIEW_TEXT" : name === REGENERATE_SCENARIO ? "REGENERATE_TEXT" : "DEFAULT";
      scenario = this.options.scenarios.get(name) ?? this.options.scenarios.get(DEFAULT_SCENARIO) ?? failed;
      args = hooked ? hookedDirective?.args ?? {} : directive && name === directive.name ? directive.args : via === "REGENERATE_TEXT" && regenerate ? { proposal: regenerate[1]!, base: regenerate[2]! } : {};
    }
    this.selections.push({ request_key: request.request_key, scenario: scenario.name, via, attempt });
    if (pulled.ok && scenario.unavailable?.(attempt)) {
      throw new BridgeUnavailableError("the test adapter scenario is scripted as a provider outage");
    }
    const state: TurnState = {
      request, handle, scenario, args, attempt, resumes: 0, step: 0, items: [], position: 0, sequence: 0, delivered: [], lost: null, replay: [],
      terminal: false, cancelled: false, submittedKeys: new Set(), status: "STREAMING", continuation: "NONE", interaction: null,
    };
    this.turns.set(request.request_key, state);
    state.items = pulled.ok ? this.stepItems(state, pulled.content) : [{ event: "turn.failed", payload: { error: pulled.error } }];
    return handle;
  }

  async *streamTurn(handle: TurnHandle, options: StreamTurnOptions = {}): AsyncIterable<BridgeEvent> {
    this.noteCall("streamTurn", handle.attemptId);
    const state = this.state(handle);
    if (state.lost) throw new BridgeStreamLostError("test adapter stream lost; resume first");
    while (state.replay.length > 0) {
      yield structuredClone(state.replay.shift() as BridgeEvent);
    }
    while (state.position < state.items.length) {
      if (state.cancelled || options.signal?.aborted) return;
      const item = state.items[state.position]!;
      if (state.terminal && !("late" in item && item.late)) return;
      state.position += 1;
      if ("cut" in item) {
        state.lost = item.cut;
        throw new BridgeStreamLostError("test adapter stream cut");
      }
      if ("marker" in item) {
        await this.options.onMarker?.(item.marker, { turnId: state.handle.turnId, attemptId: state.handle.attemptId, taskId: state.request.task_id });
        continue;
      }
      if ("hang" in item) {
        if (!options.signal?.aborted) {
          await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
        }
        return;
      }
      if ("hold" in item) {
        await this.heldUntilReleased(item.hold, options.signal);
        continue;
      }
      if ("release" in item) {
        this.release(item.release);
        continue;
      }
      if ("raw" in item) {
        // A raw document is yielded as written; a numeric sequence in it still counts, so the next filled event follows it.
        const sequence = (item.raw as { sequence?: unknown }).sequence;
        if (typeof sequence === "number" && Number.isInteger(sequence)) state.sequence = Math.max(state.sequence, sequence);
        yield structuredClone(item.raw) as unknown as BridgeEvent;
        continue;
      }
      const event = this.event(state, item.event, item.payload);
      state.delivered.push(event);
      yield structuredClone(event);
      if (event.type === "turn.completed") {
        const reason = String((event.payload as { terminal_reason: string }).terminal_reason);
        if (TERMINAL_OPEN.has(reason)) {
          state.status = reason as TurnStatus["state"];
          return;
        }
        state.terminal = true;
        state.status = "COMPLETED";
      }
      if (event.type === "turn.failed") {
        state.terminal = true;
        state.status = "FAILED";
      }
      if (event.type === "turn.cancelled") {
        state.terminal = true;
        state.status = "CANCELLED";
      }
    }
  }

  async submitToolResults(handle: TurnHandle, results: readonly ToolResult[]): Promise<SubmitAck> {
    this.noteCall("submitToolResults", handle.attemptId);
    const state = this.state(handle);
    const keys = results.map((result) => result.request_key);
    if (keys.length > 0 && keys.every((key) => state.submittedKeys.has(key))) return { accepted: true, duplicate: true };
    this.submittedTools.push(results.map((result) => structuredClone(result)));
    for (const key of keys) state.submittedKeys.add(key);
    state.continuation = "TOOL_RESULTS";
    state.interaction = null;
    await this.advance(state);
    return { accepted: true, duplicate: false };
  }

  async submitInteractionResult(handle: TurnHandle, result: InteractionResult): Promise<SubmitAck> {
    this.noteCall("submitInteractionResult", handle.attemptId);
    const state = this.state(handle);
    if (state.submittedKeys.has(result.request_key)) return { accepted: true, duplicate: true };
    this.submittedInteractions.push(structuredClone(result));
    state.submittedKeys.add(result.request_key);
    state.continuation = "INTERACTION_RESULT";
    state.interaction = structuredClone(result);
    await this.advance(state);
    return { accepted: true, duplicate: false };
  }

  async cancelModelTurn(handle: TurnHandle, reason: CancelReason): Promise<CancelOutcome> {
    this.noteCall("cancelModelTurn", handle.attemptId);
    this.cancels.push(reason);
    const state = this.turns.get(handle.requestKey);
    if (state) {
      state.cancelled = true;
      state.status = "CANCELLED";
    }
    return { requested_by: reason, provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: null };
  }

  async getTurnStatus(handle: TurnHandle): Promise<TurnStatus> {
    this.noteCall("getTurnStatus", handle.attemptId);
    const state = this.turns.get(handle.requestKey);
    if (!state) return { state: "UNKNOWN", last_sequence: 0, resumable: false, capability_revision: TEST_ADAPTER_CAPABILITY_REVISION };
    return { state: state.status, last_sequence: state.sequence, resumable: state.lost !== null, capability_revision: TEST_ADAPTER_CAPABILITY_REVISION };
  }

  async resumeTurn(request: ResumeTurnRequest): Promise<TurnHandle> {
    this.noteCall("resumeTurn", request.attempt_id);
    const state = this.turns.get(request.request_key);
    if (!state) throw new BridgeUnavailableError("the test adapter has no such turn");
    if (state.lost) {
      const replay = state.lost.replay;
      state.lost = null;
      state.resumes += 1;
      // Byte-identical replay (same ids and sequences): the boundary accepts it only after this resume.
      state.replay = replay > 0 ? state.delivered.slice(-replay).map((event) => structuredClone(event)) : [];
    }
    // CI-13: a resume pulls again; a refusal ends the turn with the mapped error and nothing scripted after it.
    const pulled = await this.pull(state.request);
    if (!pulled.ok) {
      state.items = [{ event: "turn.failed", payload: { error: pulled.error } }];
      state.position = 0;
      state.replay = [];
    }
    return { turnId: request.turn_id, attemptId: request.attempt_id, requestKey: request.request_key };
  }

  // ---------------------------------------------------------------- helpers

  private noteCall(call: string, attemptId: string): void {
    this.calls.push(call);
    const notes = this.callsByAttempt.get(attemptId) ?? [];
    notes.push({ call, at_utc_ms: Date.now() });
    this.callsByAttempt.set(attemptId, notes);
  }

  /** Parks the stream until `release(key)` or the abort (Stop); nothing but those two ends it, and no timer runs. */
  private heldUntilReleased(key: string, signal: AbortSignal | undefined): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const waiters = this.holds.get(key) ?? new Set<() => void>();
      this.holds.set(key, waiters);
      const done = () => {
        waiters.delete(done);
        if (waiters.size === 0 && this.holds.get(key) === waiters) this.holds.delete(key);
        resolve();
      };
      waiters.add(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  /** Lets go of every stream parked on `key`; a key nobody holds is a no-op. */
  private release(key: string): void {
    for (const done of [...(this.holds.get(key) ?? [])]) done();
  }

  private async pull(request: BridgeRequest): Promise<ContentPullOutcome> {
    const port = this.options.pull();
    if (!port) {
      // Never a fallback to refs or cached text: without the port nothing may be sent (typed, nothing dispatched).
      const outcome: ContentPullOutcome = {
        ok: false,
        refusal: { code: "ACTOR_CONTEXT_NOT_LIVE", message_safe: "The content pull port is not bound; nothing was sent." },
        error: { schema_version: "ai_native.agent_bridge.error.v1", code: "CAPABILITY_UNSUPPORTED", retryable: false, consumer_action: "NONE",
          side_effect_state: "NONE_DISPATCHED", auto_fallback: false, retry_after_seconds: null, message_safe: "The content pull port is not bound; nothing was sent." },
      };
      this.pulls.push(outcome);
      return outcome;
    }
    const outcome = await pullContent(port, {
      actor_context_ref: request.actor_context_ref, turn_id: request.turn_id, attempt_id: request.attempt_id, request_key: request.request_key,
    });
    this.pulls.push(outcome);
    return outcome;
  }

  /** The next step after a submission: pull again (CI-13), then compute the step from what was pulled. */
  private async advance(state: TurnState): Promise<void> {
    state.step += 1;
    state.status = "STREAMING";
    const pulled = await this.pull(state.request);
    state.items = pulled.ok ? this.stepItems(state, pulled.content) : [{ event: "turn.failed", payload: { error: pulled.error } }];
    state.position = 0;
  }

  private stepItems(state: TurnState, content: AiNativeContextMaterialization): ScriptItem[] {
    return state.scenario.step({
      scenario: state.scenario.name,
      args: state.args,
      step: state.step,
      attempt: state.attempt,
      resumes: state.resumes,
      turnId: state.handle.turnId,
      attemptId: state.handle.attemptId,
      taskId: state.request.task_id,
      userText: userTextOf(content),
      pinned: pinnedRefsOf(content),
      offeredTools: content.tools.map((tool) => tool.name),
      toolResults: toolResultsOf(content),
      interaction: state.interaction,
      bridgeCalls: (attemptId) => this.callsOf(attemptId),
      content,
    });
  }

  private event(state: TurnState, type: ScriptEventType, payload: Record<string, unknown>): BridgeEvent {
    state.sequence += 1;
    const { turnId, attemptId } = state.handle;
    const filled = type === "turn.started"
      ? { model_profile_ref: state.request.model_profile_ref ?? TEST_ADAPTER_PROFILE_REF, capability_revision: TEST_ADAPTER_CAPABILITY_REVISION, bridge_version: TEST_ADAPTER_BRIDGE_VERSION,
        provider_request_ref: providerRequestRef(attemptId, state.step), continuation_of: state.continuation, ...payload }
      : payload;
    return {
      schema_version: "ai_native.agent_bridge.event.v1",
      event_id: `tadp.${attemptId}.${state.sequence}`,
      turn_id: turnId,
      attempt_id: attemptId,
      sequence: state.sequence,
      step_index: state.step,
      emitted_at: new Date(BASE_TIME_MS + state.sequence * 1_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
      type,
      payload: filled,
    } as unknown as BridgeEvent;
  }

  private state(handle: TurnHandle): TurnState {
    const state = this.turns.get(handle.requestKey);
    if (!state) throw new BridgeUnavailableError("the test adapter has no such turn");
    return state;
  }
}
