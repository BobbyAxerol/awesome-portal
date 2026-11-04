/**
 * S8-B1 · the validating boundary around whichever bridge is bound (DX-235,
 * Q-03): FixtureBridge, the UnavailableBridge or Bobby's registered adapter.
 * Bound only while `FEATURE_AI_NATIVE_PROVIDER` is on; with the flag off the
 * module returns the S7 binding object itself.
 *
 * Rules (the gateway sees only what passes):
 * - capabilities: the zod mirror; the contract major and every schema
 *   version the consumer speaks must be supported, else
 *   `ProviderCapabilityError(PROVIDER_CONTRACT_INCOMPATIBLE)` (HF-V1-18); an
 *   auto-approved SDK tool or a business tool outside the gateway refuses the
 *   whole capability (`CAPABILITY_REFUSED`, HF-V1-10);
 * - per event: the zod mirror (schema_version, typed payload,
 *   `arguments_complete: true`, interactions CONTEXT_ONLY clarification /
 *   suggestion, errors `auto_fallback: false`), the handle, a contiguous
 *   sequence (a gap throws `BridgeStreamLostError` so the gateway resumes), a
 *   repeated sequence only after a resume and only byte-identical (else a
 *   synthetic `turn.failed TIMEOUT RECONCILE_RECEIPTS_FIRST`), nothing after
 *   a terminal event (ignored and logged); an unknown type or an invalid
 *   payload becomes a synthetic `turn.failed CAPABILITY_UNSUPPORTED`, never a
 *   silent drop; partial tool arguments and an over-claiming interaction
 *   reach the gateway's S7 policy refusal unchanged (DX-S8-B1-9 amended);
 * - `message_safe` of every bridge error is scanned with the SCOPE_MANIFEST
 *   secret patterns; a hit is replaced by `The AI provider failed.` and only
 *   `raw_error_ref` is kept;
 * - every non-stream call is bounded by `AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS`;
 *   a submit or cancel that times out answers a typed
 *   `PROVIDER_UNAVAILABLE` with `side_effect_state UNKNOWN`.
 *
 * What it never does: retry a call, call a provider by itself, hold a
 * PortalUser, change a valid event, or let a request out that the request
 * schema refuses (a field outside `request.v1` cannot leave).
 */

import { Logger } from "@nestjs/common";

import {
  BRIDGE_CONTRACT_VERSION,
  BRIDGE_SCHEMA_VERSIONS,
  type AgentBridgePort,
  type BridgeErrorV1,
  type BridgeEvent,
  type BridgeRequest,
  type CancelOutcome,
  type CancelReason,
  type Capabilities,
  type CapabilitiesQuery,
  type InteractionResult,
  type ResumeTurnRequest,
  type StreamTurnOptions,
  type SubmitAck,
  type ToolResult,
  type TurnHandle,
  type TurnStatus,
} from "../bridge/contract";
import { BridgeStreamLostError, BridgeUnavailableError } from "../bridge/port";
import { canonicalJson } from "../context/canonical";
import {
  BridgeCancelOutcomeSchema,
  BridgeCapabilitiesSchema,
  BridgeCapabilitiesShapeSchema,
  BridgeEventSchema,
  BridgeInteractionResultSchema,
  BridgeRequestSchema,
  BridgeSubmitAckSchema,
  BridgeToolResultSchema,
  BridgeTurnStatusSchema,
} from "./bridge.schemas";
import { exchangeLoopIncompatibility } from "./orchestration"; // S11-C2 (A: §5.4)

/** SCOPE_MANIFEST `secrets_rules.content_patterns` (IMPL/SCOPE_MANIFEST.yaml:395-406). */
export const SECRET_PATTERNS: readonly RegExp[] = Object.freeze([
  /-----BEGIN ([A-Z]+ )*PRIVATE KEY-----/,
  /\bsk-(proj-)?[A-Za-z0-9_-]{20,}/,
  /\bsk-ant-[A-Za-z0-9_-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(ghp|gho|ghs|ghu)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
  /Bearer [A-Za-z0-9._~+/=-]{24,}/,
  /"(api_key|apiKey|access_token|refresh_token|client_secret|password|session_token|cookie)"\s*:\s*"[^"<>{}$]{8,}"/,
]);

export const SCRUBBED_MESSAGE = "The AI provider failed.";

/** The schema versions the consumer speaks (the plan only when the bridge accepts one). */
const REQUIRED_SCHEMA_VERSIONS = [
  BRIDGE_SCHEMA_VERSIONS.request,
  BRIDGE_SCHEMA_VERSIONS.event,
  BRIDGE_SCHEMA_VERSIONS.error,
  BRIDGE_SCHEMA_VERSIONS.capabilities,
  BRIDGE_SCHEMA_VERSIONS.usageReceipt,
  BRIDGE_SCHEMA_VERSIONS.toolResult,
  BRIDGE_SCHEMA_VERSIONS.interactionResult,
] as const;

export type ProviderCapabilityAbsence = "PROVIDER_CONTRACT_INCOMPATIBLE" | "CAPABILITY_REFUSED";

/** A capability document the consumer refuses (typed; the capability read projects it as an absence). */
export class ProviderCapabilityError extends Error {
  constructor(
    readonly absence: ProviderCapabilityAbsence,
    readonly detail: string,
    readonly contract: Capabilities["contract"] | null = null,
    readonly bridgeVersion: string | null = null,
  ) {
    super(`provider capability refused: ${absence} (${detail})`);
    this.name = "ProviderCapabilityError";
  }
}

/** A bounded non-stream call ran out of time. */
export class BridgeCallTimeoutError extends BridgeUnavailableError {
  constructor(method: string) {
    super(`bridge ${method} timed out`);
    this.name = "BridgeCallTimeoutError";
  }
}

/** Where the bound bridge came from (the capability read names a missing adapter). */
export type BridgeOrigin = "FIXTURE" | "ADAPTER" | "ADAPTER_NOT_REGISTERED" | "UNAVAILABLE";

export interface ValidatingBridgeOptions {
  timeoutMs: number;
  origin: BridgeOrigin;
  logger?: Pick<Logger, "warn">;
}

/** Contract compatibility of a capability document (DX-235, HF-V1-18). */
export function contractCompatibility(contract: Capabilities["contract"]): { compatible: boolean; incompatibility: string | null } {
  const major = (version: string) => version.split(".")[0];
  if (major(contract.contract_version) !== major(BRIDGE_CONTRACT_VERSION)) {
    return { compatible: false, incompatibility: `CONTRACT_MAJOR ${contract.contract_version} (consumer ${BRIDGE_CONTRACT_VERSION})` };
  }
  const required: string[] = [...REQUIRED_SCHEMA_VERSIONS, ...(contract.accepts_context_delivery_plan ? [BRIDGE_SCHEMA_VERSIONS.contextDeliveryPlan] : [])];
  const missing = required.filter((version) => !contract.supported_schema_versions.includes(version));
  if (missing.length > 0) return { compatible: false, incompatibility: `SCHEMA_VERSION_MISSING ${missing.join(",")}`.slice(0, 200) };
  // S11-C2 (A: §5.4): one orchestrator; a bridge that runs its own SDK loop would call tools on its own clock.
  const loop = exchangeLoopIncompatibility(contract.exchange_loop_mode);
  if (loop !== null) return { compatible: false, incompatibility: loop.slice(0, 200) };
  return { compatible: true, incompatibility: null };
}

/** DX-235: a secret-like `message_safe` is replaced and only `raw_error_ref` is kept. */
export function scrubBridgeError(error: BridgeErrorV1): BridgeErrorV1 {
  if (!SECRET_PATTERNS.some((pattern) => pattern.test(error.message_safe))) return error;
  const { tool_call_id: _tool, provider_request_ref: _request, message_safe: _message, ...rest } = error;
  return { ...rest, message_safe: SCRUBBED_MESSAGE };
}

interface StreamState {
  last: number;
  stepIndex: number;
  seen: Map<number, string>;
  resumed: boolean;
  terminal: boolean;
}

const MAXIMUM_TRACKED_TURNS = 256;

function isTerminal(event: BridgeEvent): boolean {
  if (event.type === "turn.failed" || event.type === "turn.cancelled") return true;
  return event.type === "turn.completed" && event.payload.terminal_reason !== "AWAITING_TOOL_RESULTS" && event.payload.terminal_reason !== "AWAITING_INTERACTION";
}

/**
 * DX-S8-B1-9 (amended, F1): the two invalid events the S7 gateway already
 * refuses by policy pass through unchanged, so flag on keeps the S7 outcome:
 * a tool call with partial arguments (refused FAILED TOOL_ARGUMENTS_INCOMPLETE,
 * never dispatched) and an interaction that claims more than a CONTEXT_ONLY
 * clarification / suggestion (model turn cancelled POLICY,
 * INTERACTION_REFUSED_BY_POLICY). Only those fields may be wrong: the event
 * must pass the mirror once they are set to the allowed values.
 */
function gatewayPolicyRefuses(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const event = raw as { type?: unknown; payload?: unknown };
  if (typeof event.payload !== "object" || event.payload === null) return false;
  if (event.type === "tool.call.completed") {
    return BridgeEventSchema.safeParse({ ...event, payload: { ...event.payload, arguments_complete: true } }).success;
  }
  if (event.type === "interaction.requested") {
    const kind = (event.payload as { kind?: unknown }).kind;
    const allowedKind = kind === "clarification" || kind === "suggestion" ? kind : "clarification";
    return BridgeEventSchema.safeParse({ ...event, payload: { ...event.payload, effect: "CONTEXT_ONLY", kind: allowedKind } }).success;
  }
  return false;
}

function providerUnavailable(message: string, sideEffect: BridgeErrorV1["side_effect_state"]): BridgeErrorV1 {
  return {
    schema_version: "ai_native.agent_bridge.error.v1", code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "RECONCILE_RECEIPTS_FIRST",
    side_effect_state: sideEffect, auto_fallback: false, retry_after_seconds: null, message_safe: message,
  };
}

export class ValidatingBridge implements AgentBridgePort {
  private readonly streams = new Map<string, StreamState>();
  private readonly logger: Pick<Logger, "warn">;

  constructor(readonly inner: AgentBridgePort, private readonly options: ValidatingBridgeOptions) {
    this.logger = options.logger ?? new Logger("AiNativeValidatingBridge");
  }

  get origin(): BridgeOrigin {
    return this.options.origin;
  }

  async getCapabilities(query: CapabilitiesQuery): Promise<Capabilities> {
    const raw = await this.bounded("getCapabilities", () => this.inner.getCapabilities(query));
    const shape = BridgeCapabilitiesShapeSchema.safeParse(raw);
    if (!shape.success) throw new ProviderCapabilityError("CAPABILITY_REFUSED", "capabilities do not match capabilities.v1");
    const compatibility = contractCompatibility(shape.data.contract as Capabilities["contract"]);
    if (!compatibility.compatible) {
      throw new ProviderCapabilityError("PROVIDER_CONTRACT_INCOMPATIBLE", compatibility.incompatibility ?? "incompatible", shape.data.contract as Capabilities["contract"], shape.data.bridge_version);
    }
    if (!BridgeCapabilitiesSchema.safeParse(raw).success) {
      throw new ProviderCapabilityError("CAPABILITY_REFUSED", "built_in_tools_policy auto-approves a tool or bypasses the gateway", shape.data.contract as Capabilities["contract"], shape.data.bridge_version);
    }
    return raw;
  }

  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    if (!BridgeRequestSchema.safeParse(req).success) throw new Error("the bridge request does not match request.v1; nothing was sent");
    const handle = await this.bounded("startTurn", () => this.inner.startTurn(req));
    this.assertHandle(handle, req);
    return handle;
  }

  async resumeTurn(req: ResumeTurnRequest): Promise<TurnHandle> {
    if (!BridgeRequestSchema.safeParse(req).success) throw new Error("the bridge resume request does not match request.v1; nothing was sent");
    const state = this.state(req.request_key, req.resume.after_sequence);
    state.resumed = true;
    const handle = await this.bounded("resumeTurn", () => this.inner.resumeTurn(req));
    this.assertHandle(handle, req);
    return handle;
  }

  async *streamTurn(handle: TurnHandle, options: StreamTurnOptions = {}): AsyncIterable<BridgeEvent> {
    const state = this.state(handle.requestKey, options.afterSequence ?? 0);
    for await (const raw of this.inner.streamTurn(handle, options)) {
      if (state.terminal) {
        this.logger.warn(`bridge event after a terminal event ignored (attempt ${handle.attemptId})`);
        continue;
      }
      const parsed = BridgeEventSchema.safeParse(raw);
      if (!parsed.success && !gatewayPolicyRefuses(raw)) {
        yield this.synthetic(handle, state, "CAPABILITY_UNSUPPORTED", "The AI provider sent an event this contract version does not define; nothing more was read.");
        return;
      }
      const event = raw as BridgeEvent;
      if (event.turn_id !== handle.turnId || event.attempt_id !== handle.attemptId) {
        yield this.synthetic(handle, state, "CAPABILITY_UNSUPPORTED", "The AI provider sent an event of another turn; nothing more was read.");
        return;
      }
      const canonical = canonicalJson(raw);
      if (event.sequence <= state.last) {
        const recorded = state.seen.get(event.sequence);
        if (state.resumed && (recorded === undefined || recorded === canonical)) {
          yield event; // a byte-identical replay; the gateway skips it by its persisted cursor
          continue;
        }
        yield this.synthetic(handle, state, "TIMEOUT", "The AI provider replayed an event that differs from the one received; read receipts before any retry.");
        return;
      }
      if (event.sequence !== state.last + 1) throw new BridgeStreamLostError(`bridge sequence gap: ${event.sequence} after ${state.last}`);
      state.seen.set(event.sequence, canonical);
      state.last = event.sequence;
      state.stepIndex = event.step_index;
      const delivered = event.type === "turn.failed" ? { ...event, payload: { error: scrubBridgeError(event.payload.error) } } : event;
      if (isTerminal(event)) state.terminal = true;
      yield delivered as BridgeEvent;
    }
  }

  async submitToolResults(handle: TurnHandle, results: readonly ToolResult[]): Promise<SubmitAck> {
    if (results.some((result) => !BridgeToolResultSchema.safeParse(result).success)) {
      throw new Error("a tool result does not match tool_result.v1; nothing was sent");
    }
    return this.ack("submitToolResults", () => this.inner.submitToolResults(handle, results));
  }

  async submitInteractionResult(handle: TurnHandle, result: InteractionResult): Promise<SubmitAck> {
    if (!BridgeInteractionResultSchema.safeParse(result).success) throw new Error("the interaction result does not match interaction_result.v1; nothing was sent");
    return this.ack("submitInteractionResult", () => this.inner.submitInteractionResult(handle, result));
  }

  async cancelModelTurn(handle: TurnHandle, reason: CancelReason): Promise<CancelOutcome> {
    let outcome: unknown;
    try {
      outcome = await this.bounded("cancelModelTurn", () => this.inner.cancelModelTurn(handle, reason));
    } catch {
      return providerUnavailable("The AI provider did not confirm the stop.", "UNKNOWN");
    }
    const parsed = BridgeCancelOutcomeSchema.safeParse(outcome);
    if (!parsed.success) return providerUnavailable("The AI provider answered the stop outside the contract.", "UNKNOWN");
    const typed = outcome as CancelOutcome;
    return "schema_version" in typed ? scrubBridgeError(typed) : typed;
  }

  async getTurnStatus(handle: TurnHandle): Promise<TurnStatus> {
    const status = await this.bounded("getTurnStatus", () => this.inner.getTurnStatus(handle));
    if (!BridgeTurnStatusSchema.safeParse(status).success) return { state: "UNKNOWN", last_sequence: 0, resumable: false, capability_revision: "unknown" };
    return status;
  }

  // ---------------------------------------------------------------- helpers

  private async ack(method: string, call: () => Promise<SubmitAck>): Promise<SubmitAck> {
    let ack: unknown;
    try {
      ack = await this.bounded(method, call);
    } catch (error) {
      if (error instanceof BridgeCallTimeoutError) return providerUnavailable("The AI provider did not acknowledge in time; read receipts before any retry.", "UNKNOWN");
      throw error;
    }
    if (!BridgeSubmitAckSchema.safeParse(ack).success) return providerUnavailable("The AI provider acknowledged outside the contract; read receipts before any retry.", "UNKNOWN");
    const typed = ack as SubmitAck;
    return "schema_version" in typed ? scrubBridgeError(typed) : typed;
  }

  /** One bounded call; never retried. */
  private bounded<T>(method: string, call: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new BridgeCallTimeoutError(method)), this.options.timeoutMs);
      timer.unref?.();
    });
    return Promise.race([Promise.resolve().then(call), timeout]).finally(() => clearTimeout(timer));
  }

  private assertHandle(handle: TurnHandle, req: BridgeRequest): void {
    if (!handle || handle.turnId !== req.turn_id || handle.attemptId !== req.attempt_id || handle.requestKey !== req.request_key) {
      throw new Error("the bridge answered with a handle of another turn");
    }
  }

  private state(requestKey: string, afterSequence: number): StreamState {
    let state = this.streams.get(requestKey);
    if (!state) {
      if (this.streams.size >= MAXIMUM_TRACKED_TURNS) {
        const oldest = this.streams.keys().next().value;
        if (oldest !== undefined) this.streams.delete(oldest);
      }
      state = { last: 0, stepIndex: 0, seen: new Map(), resumed: false, terminal: false };
      this.streams.set(requestKey, state);
    }
    // A consumer restart resumes from its persisted cursor: nothing at or below it is new.
    if (afterSequence > state.last) state.last = afterSequence;
    return state;
  }

  private synthetic(handle: TurnHandle, state: StreamState, code: "CAPABILITY_UNSUPPORTED" | "TIMEOUT", message: string): BridgeEvent {
    state.terminal = true;
    state.last += 1;
    const error: BridgeErrorV1 = code === "TIMEOUT"
      ? { schema_version: "ai_native.agent_bridge.error.v1", code, retryable: false, consumer_action: "RECONCILE_RECEIPTS_FIRST", side_effect_state: "UNKNOWN", auto_fallback: false, retry_after_seconds: null, message_safe: message }
      : { schema_version: "ai_native.agent_bridge.error.v1", code, retryable: false, consumer_action: "NONE", side_effect_state: "UNKNOWN", auto_fallback: false, retry_after_seconds: null, message_safe: message };
    this.logger.warn(`bridge boundary closed attempt ${handle.attemptId}: ${code}`);
    return {
      schema_version: "ai_native.agent_bridge.event.v1",
      event_id: `boundary.${handle.attemptId}.${state.last}`,
      turn_id: handle.turnId,
      attempt_id: handle.attemptId,
      sequence: state.last,
      step_index: state.stepIndex,
      type: "turn.failed",
      payload: { error },
    };
  }
}
