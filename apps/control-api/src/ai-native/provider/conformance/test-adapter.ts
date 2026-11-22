/**
 * S11-C2 · the provider test adapter (addendum A: §5.3, DX-305): an
 * `AgentBridgePort` that only scripts model events. It is registered exactly
 * where a real adapter registers (`AI_NATIVE_PROVIDER_ADAPTER` behind the
 * validating boundary), so every event passes the same boundary, the same
 * gateway, the same tools, services and stores as a real provider's would.
 *
 * A script is a list of items for one attempt: a model event (ids, sequence,
 * step index and time are filled in), a raw document (a malformed event is
 * yielded as written), a cut (the stream is lost; after `resumeTurn` the last
 * N delivered events are replayed byte for byte), a marker (a world action
 * the scenario performs between two events, such as an administrator
 * removing a membership; the adapter itself never writes anything), a hang
 * (the stream waits for Stop) and late items (yielded after a terminal event).
 * A `turn.completed AWAITING_*` ends the step; the next step streams only
 * after the gateway submitted what the step waits for (one orchestrator,
 * `orchestration.ts`). With a content pull port the adapter pulls the
 * materialized content at every start and continuation exactly as a real
 * in-process adapter must (CI-13), and ends the turn with the mapped bridge
 * error when the pull is refused.
 *
 * What it never does: run a tool, read or write a store, call a network,
 * read a secret, or present scripted output as a real model or a real
 * QuantBT result (its profile is `TEST_ADAPTER`, its usage is labelled
 * `test_adapter.usage.v1`).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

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
} from "../../bridge/contract";
import { DEFAULT_FIXTURE_DIR } from "../../bridge/fixture-bridge";
import { BridgeStreamLostError, BridgeUnavailableError } from "../../bridge/port";
import { pullContent, type AiNativeContentPullPort, type ContentPullOutcome } from "../content-port";

export type ScriptEventType = BridgeEvent["type"];

export type ScriptItem =
  | { event: ScriptEventType; payload: Record<string, unknown>; late?: boolean }
  | { raw: Record<string, unknown>; late?: boolean }
  | { cut: { replay: number } }
  | { marker: string }
  | { hang: true };

export interface ScriptContext {
  turnId: string;
  attemptId: string;
  taskId: string;
  /** 0 for the first attempt this adapter saw in the run, 1 for the next, … */
  attemptIndex: number;
  request: BridgeRequest;
}

export type Script = (context: ScriptContext) => ScriptItem[];

export interface ProviderTestAdapterOptions {
  /** Mutates the canonical capability document (connection revoked, another loop mode, …). */
  capabilities?: (doc: Capabilities) => Capabilities;
  /** `startTurn` refuses as an unconfigured provider would (typed PROVIDER_UNAVAILABLE upstream). */
  unavailable?: boolean;
  /** World actions between events (the scenario's callback; never the adapter). */
  onMarker?: (name: string, context: ScriptContext) => Promise<void> | void;
  /** CI-13: pull the materialized content at every start / continuation / resume. */
  pull?: AiNativeContentPullPort;
  /** Observation hooks of the runner (ordering checks); they read, never write. */
  onStart?: (request: BridgeRequest) => Promise<void> | void;
  onSubmitTools?: (results: readonly ToolResult[]) => Promise<void> | void;
}

interface TurnState {
  context: ScriptContext;
  items: ScriptItem[];
  position: number;
  sequence: number;
  step: number;
  delivered: BridgeEvent[];
  lost: { replay: number } | null;
  replay: BridgeEvent[];
  terminal: boolean;
  cancelled: boolean;
  submittedKeys: Set<string>;
  status: TurnStatus["state"];
}

const BASE_TIME_MS = Date.UTC(2026, 9, 25, 9, 0, 0);
const TERMINAL_REASONS_OPEN = new Set(["AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION"]);

/** The canonical capability document of the TEST_ADAPTER profile (the bridge fixture, one source of truth). */
export function testAdapterCapabilities(): Capabilities {
  return JSON.parse(readFileSync(join(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8")) as Capabilities;
}

export class ProviderTestAdapter implements AgentBridgePort {
  readonly runtimeLabel = "TEST_ADAPTER" as const;
  readonly calls: string[] = [];
  readonly requests: BridgeRequest[] = [];
  readonly capabilityQueries: CapabilitiesQuery[] = [];
  readonly submittedTools: ToolResult[][] = [];
  readonly submittedInteractions: InteractionResult[] = [];
  readonly cancels: CancelReason[] = [];
  readonly pulls: ContentPullOutcome[] = [];
  private readonly turns = new Map<string, TurnState>();
  private attempts = 0;

  constructor(private readonly script: Script, private readonly options: ProviderTestAdapterOptions = {}) {}

  /** Script the provider as (un)available for the next starts (a provider outage that ends). */
  setUnavailable(unavailable: boolean): void {
    this.options.unavailable = unavailable;
  }

  /** Bridge calls without capability reads. */
  turnCalls(): string[] {
    return this.calls.filter((call) => call !== "getCapabilities");
  }

  async getCapabilities(query: CapabilitiesQuery): Promise<Capabilities> {
    this.calls.push("getCapabilities");
    this.capabilityQueries.push(query);
    const doc = testAdapterCapabilities();
    return this.options.capabilities ? this.options.capabilities(doc) : doc;
  }

  async startTurn(request: BridgeRequest): Promise<TurnHandle> {
    this.calls.push("startTurn");
    this.requests.push(request);
    await this.options.onStart?.(request);
    if (this.options.unavailable) throw new BridgeUnavailableError("the test adapter is scripted as unavailable");
    const handle: TurnHandle = { turnId: request.turn_id, attemptId: request.attempt_id, requestKey: request.request_key };
    const existing = this.turns.get(request.request_key);
    if (existing) return handle;
    const context: ScriptContext = { turnId: request.turn_id, attemptId: request.attempt_id, taskId: request.task_id, attemptIndex: this.attempts++, request };
    const state: TurnState = {
      context, items: this.script(context), position: 0, sequence: 0, step: 0, delivered: [], lost: null, replay: [],
      terminal: false, cancelled: false, submittedKeys: new Set(), status: "STREAMING",
    };
    this.turns.set(request.request_key, state);
    await this.pull(state);
    return handle;
  }

  async *streamTurn(handle: TurnHandle, options: StreamTurnOptions = {}): AsyncIterable<BridgeEvent> {
    this.calls.push("streamTurn");
    const state = this.state(handle);
    if (state.lost) throw new BridgeStreamLostError("test adapter stream lost; resume first");
    while (state.replay.length > 0) {
      const event = state.replay.shift() as BridgeEvent;
      yield structuredClone(event);
    }
    while (state.position < state.items.length) {
      if (state.cancelled || options.signal?.aborted) return;
      const item = state.items[state.position];
      if (state.terminal && !("late" in item && item.late)) return;
      state.position += 1;
      if ("cut" in item) {
        state.lost = item.cut;
        throw new BridgeStreamLostError("test adapter stream cut");
      }
      if ("marker" in item) {
        await this.options.onMarker?.(item.marker, state.context);
        continue;
      }
      if ("hang" in item) {
        if (!options.signal?.aborted) {
          await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
        }
        return;
      }
      if ("raw" in item) {
        yield structuredClone(item.raw) as unknown as BridgeEvent;
        continue;
      }
      const event = this.event(state, item.event, item.payload);
      state.delivered.push(event);
      yield structuredClone(event);
      if (event.type === "turn.completed") {
        const reason = String((event.payload as { terminal_reason: string }).terminal_reason);
        if (TERMINAL_REASONS_OPEN.has(reason)) {
          state.status = reason as TurnStatus["state"];
          state.step += 1;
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
    this.calls.push("submitToolResults");
    const state = this.state(handle);
    const keys = results.map((result) => result.request_key);
    if (keys.length > 0 && keys.every((key) => state.submittedKeys.has(key))) return { accepted: true, duplicate: true };
    await this.options.onSubmitTools?.(results);
    this.submittedTools.push(results.map((result) => structuredClone(result)));
    for (const key of keys) state.submittedKeys.add(key);
    state.status = "STREAMING";
    await this.pull(state);
    return { accepted: true, duplicate: false };
  }

  async submitInteractionResult(handle: TurnHandle, result: InteractionResult): Promise<SubmitAck> {
    this.calls.push("submitInteractionResult");
    const state = this.state(handle);
    if (state.submittedKeys.has(result.request_key)) return { accepted: true, duplicate: true };
    this.submittedInteractions.push(structuredClone(result));
    state.submittedKeys.add(result.request_key);
    state.status = "STREAMING";
    await this.pull(state);
    return { accepted: true, duplicate: false };
  }

  async cancelModelTurn(handle: TurnHandle, reason: CancelReason): Promise<CancelOutcome> {
    this.calls.push("cancelModelTurn");
    this.cancels.push(reason);
    const state = this.turns.get(handle.requestKey);
    if (state) {
      state.cancelled = true;
      state.status = "CANCELLED";
    }
    return { requested_by: reason, provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: null };
  }

  async getTurnStatus(handle: TurnHandle): Promise<TurnStatus> {
    this.calls.push("getTurnStatus");
    const state = this.turns.get(handle.requestKey);
    if (!state) return { state: "UNKNOWN", last_sequence: 0, resumable: false, capability_revision: "cap_rev_0001" };
    return { state: state.status, last_sequence: state.sequence, resumable: state.lost !== null, capability_revision: "cap_rev_0001" };
  }

  async resumeTurn(request: ResumeTurnRequest): Promise<TurnHandle> {
    this.calls.push("resumeTurn");
    this.requests.push(request);
    const state = this.turns.get(request.request_key);
    if (!state) throw new BridgeUnavailableError("the test adapter has no such turn");
    if (state.lost) {
      const replay = state.lost.replay;
      state.lost = null;
      // The replay is byte-identical (same event ids and sequences): the boundary accepts it only after this resume.
      state.replay = replay > 0 ? state.delivered.slice(-replay).map((event) => structuredClone(event)) : [];
    }
    await this.pull(state);
    return { turnId: request.turn_id, attemptId: request.attempt_id, requestKey: request.request_key };
  }

  // ---------------------------------------------------------------- helpers

  private async pull(state: TurnState): Promise<void> {
    if (!this.options.pull) return;
    const request = state.context.request;
    const outcome = await pullContent(this.options.pull, {
      actor_context_ref: request.actor_context_ref, turn_id: request.turn_id, attempt_id: request.attempt_id, request_key: request.request_key,
    });
    this.pulls.push(outcome);
    if (!outcome.ok) {
      // CI-13: a refused pull ends the turn with the mapped bridge error; nothing scripted after it is delivered.
      state.items = [{ event: "turn.failed", payload: { error: outcome.error } }];
      state.position = 0;
    }
  }

  private event(state: TurnState, type: ScriptEventType, payload: Record<string, unknown>): BridgeEvent {
    state.sequence += 1;
    const { turnId, attemptId } = state.context;
    const filled = type === "turn.started"
      ? { model_profile_ref: "profile_test_adapter_a", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0",
        provider_request_ref: providerRequestRef(attemptId, state.step), continuation_of: state.step === 0 ? "NONE" : "TOOL_RESULTS", ...payload }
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

/** The provider request ref of one step (usage receipts name it). */
export function providerRequestRef(attemptId: string, step: number): string {
  return `preq.${attemptId}.s${step}`;
}

export interface ScriptQuantities {
  ordinary: number | null;
  read: number | null;
  write: number | null;
  output: number | null;
}

/**
 * A usage receipt in the canonical shape (`usage_receipt.v1`): REPORTED
 * values with their basis, null for an unreported value (never 0 unless the
 * basis is CONFIRMED_ABSENT), labelled with the test adapter's usage schema.
 */
export function scriptUsage(context: ScriptContext, step: number, revision: number, marker: "CUMULATIVE_SNAPSHOT" | "FINAL", quantities: ScriptQuantities): Record<string, unknown> {
  const basis = (value: number | null) => (value === null ? "UNKNOWN" : "REPORTED");
  const known = [quantities.ordinary, quantities.read, quantities.write, quantities.output];
  const availability = known.every((value) => value !== null) ? "REPORTED" : known.some((value) => value !== null) ? "PARTIAL" : "NOT_REPORTED";
  const total = quantities.ordinary !== null && quantities.read !== null && quantities.write !== null ? quantities.ordinary + quantities.read + quantities.write : null;
  return {
    receipt: {
      schema_version: "ai_native.agent_bridge.usage_receipt.v1",
      receipt_id: `rcpt.${context.attemptId}.s${step}.r${revision}`,
      turn_id: context.turnId,
      attempt_id: context.attemptId,
      provider_request_ref: providerRequestRef(context.attemptId, step),
      model_profile_ref: "profile_test_adapter_a",
      usage_revision: revision,
      marker,
      mapping_version: "usage_mapping_test_v1",
      usage_schema_ref: "test_adapter.usage.v1",
      availability,
      cache_outcome: availability === "NOT_REPORTED" ? "USAGE_NOT_REPORTED" : "NO_READ_NO_WRITE",
      quantities: {
        ordinary_input_tokens: quantities.ordinary,
        cache_read_input_tokens: quantities.read,
        cache_write_input_tokens: quantities.write,
        cache_write_buckets: [],
        input_total_tokens: total,
        output_tokens: quantities.output,
        reasoning_tokens_in_output: null,
      },
      category_basis: { ordinary_input: basis(quantities.ordinary), cache_read: basis(quantities.read), cache_write: basis(quantities.write), output: basis(quantities.output) },
      cost: { state: "UNKNOWN", pricing_ref: null },
      raw_usage_ref: null,
      recorded_at: new Date(BASE_TIME_MS + revision * 1_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    },
  };
}
