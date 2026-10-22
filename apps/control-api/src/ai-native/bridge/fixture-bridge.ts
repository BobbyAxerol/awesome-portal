/**
 * FixtureBridge: a deterministic `AgentBridgePort` that replays the consumer
 * contract transcripts in `packages/contracts/ai-native/bridge/fixtures/`
 * (dev only, behind `FEATURE_AI_NATIVE_FIXTURE_BRIDGE`).
 *
 * The transcript is chosen by a `fixture:<name>` directive that the message
 * service extracts from the user text and the gateway carries in
 * `message_bundle_ref` (`…:fixture.<name>`); the default is `plain_text`.
 * Turn and attempt ids are rewritten to the caller's handle. A `resume`
 * request inside a transcript simulates a lost stream: `streamTurn` throws
 * `BridgeStreamLostError` until `resumeTurn` is called, then replays exactly
 * what the transcript lists (including the duplicate sequence).
 *
 * What it never does: it never calls a provider or the network, never reads
 * a secret, never runs a tool (it only checks that the consumer submitted
 * results for the pending ids), and it never counts as cache-hit evidence.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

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
} from "./contract";
import { BridgeStreamLostError } from "./port";

export const FIXTURE_TRANSCRIPTS = [
  "plain_text",
  "read_tool",
  "write_proposal",
  "question_reply",
  "cancel",
  "timeout",
  "quota",
  "malformed_tool",
  "reconnect",
  /* NA-05 slice: the model reads one pinned run's evidence, then answers citing its run id. */
  "read_evidence",
] as const;
export type FixtureTranscriptName = (typeof FIXTURE_TRANSCRIPTS)[number];

/** Repository default: `<repo>/packages/contracts/ai-native/bridge/fixtures` (same depth from src/ and dist/). */
export const DEFAULT_FIXTURE_DIR = resolve(__dirname, "../../../../../packages/contracts/ai-native/bridge/fixtures");

const DIRECTIVE = /(?:^|\s)fixture:([a-z_]{3,32})(?=\s|$)/;

/** The fixture name in a user message, or null (only the known transcript names count). */
export function fixtureDirective(text: string): FixtureTranscriptName | null {
  const match = DIRECTIVE.exec(text);
  const name = match?.[1];
  return name && (FIXTURE_TRANSCRIPTS as readonly string[]).includes(name) ? (name as FixtureTranscriptName) : null;
}

type TranscriptItem = Record<string, unknown> & { schema_version: string };

interface ReplayState {
  handle: TurnHandle;
  items: TranscriptItem[];
  position: number;
  lostAwaitingResume: boolean;
  cancelled: boolean;
  submittedKeys: Set<string>;
  lastSequence: number;
  status: TurnStatus["state"];
}

export interface FixtureBridgeOptions {
  dir?: string;
  /** Test override: transcripts by name instead of files. */
  transcripts?: Partial<Record<string, readonly unknown[]>>;
}

const isEvent = (item: TranscriptItem) => item.schema_version === "ai_native.agent_bridge.event.v1";
const isRequest = (item: TranscriptItem) => item.schema_version === "ai_native.agent_bridge.request.v1";

export class FixtureBridge implements AgentBridgePort {
  private readonly dir: string;
  private readonly overrides: Partial<Record<string, readonly unknown[]>>;
  private readonly turns = new Map<string, ReplayState>();

  constructor(options: FixtureBridgeOptions = {}) {
    this.dir = options.dir ?? DEFAULT_FIXTURE_DIR;
    this.overrides = options.transcripts ?? {};
  }

  async getCapabilities(_query: CapabilitiesQuery): Promise<Capabilities> {
    return JSON.parse(readFileSync(join(this.dir, "capabilities.json"), "utf8")) as Capabilities;
  }

  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    const existing = this.turns.get(req.request_key);
    if (existing) return existing.handle;
    const name = /:fixture\.([a-z_]+)$/.exec(req.message_bundle_ref)?.[1] ?? "plain_text";
    const items = this.load(name);
    const handle: TurnHandle = { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
    this.turns.set(req.request_key, {
      handle,
      items,
      position: items.length > 0 && isRequest(items[0]) ? 1 : 0,
      lostAwaitingResume: false,
      cancelled: false,
      submittedKeys: new Set(),
      lastSequence: 0,
      status: "STREAMING",
    });
    return handle;
  }

  async *streamTurn(handle: TurnHandle, options: StreamTurnOptions = {}): AsyncIterable<BridgeEvent> {
    const state = this.state(handle);
    if (state.lostAwaitingResume) throw new BridgeStreamLostError("fixture stream lost; resume first");
    while (state.position < state.items.length) {
      if (state.cancelled || options.signal?.aborted) return;
      const item = state.items[state.position];
      if (isRequest(item)) {
        // A resume request in the transcript marks the point where the stream was lost.
        state.lostAwaitingResume = true;
        throw new BridgeStreamLostError("fixture stream lost");
      }
      if (!isEvent(item)) return; // waiting for a consumer submission
      state.position += 1;
      const event = { ...item, turn_id: handle.turnId, attempt_id: handle.attemptId } as unknown as BridgeEvent;
      state.lastSequence = Math.max(state.lastSequence, event.sequence);
      yield event;
      if (event.type === "turn.completed") {
        const reason = event.payload.terminal_reason;
        state.status = reason === "AWAITING_TOOL_RESULTS" || reason === "AWAITING_INTERACTION" ? reason : "COMPLETED";
        if (state.status !== "COMPLETED") return;
      }
      if (event.type === "turn.failed") state.status = "FAILED";
      if (event.type === "turn.cancelled") state.status = "CANCELLED";
      if (state.status === "COMPLETED" || state.status === "FAILED" || state.status === "CANCELLED") return;
    }
  }

  async submitToolResults(handle: TurnHandle, results: readonly ToolResult[]): Promise<SubmitAck> {
    const state = this.state(handle);
    const keys = results.map((result) => result.request_key);
    if (keys.length > 0 && keys.every((key) => state.submittedKeys.has(key))) return { accepted: true, duplicate: true };
    const expected: string[] = [];
    while (state.position < state.items.length && state.items[state.position].schema_version === "ai_native.agent_bridge.tool_result.v1") {
      expected.push(String(state.items[state.position].tool_call_id));
      state.position += 1;
    }
    const submitted = results.map((result) => result.tool_call_id).sort();
    if (expected.sort().join("\u0000") !== submitted.join("\u0000")) {
      throw new Error(`fixture expected tool results for [${expected.join(", ")}], got [${submitted.join(", ")}]`);
    }
    for (const key of keys) state.submittedKeys.add(key);
    state.status = "STREAMING";
    return { accepted: true, duplicate: false };
  }

  async submitInteractionResult(handle: TurnHandle, result: InteractionResult): Promise<SubmitAck> {
    const state = this.state(handle);
    if (state.submittedKeys.has(result.request_key)) return { accepted: true, duplicate: true };
    const item = state.items[state.position];
    if (!item || item.schema_version !== "ai_native.agent_bridge.interaction_result.v1") {
      throw new Error("fixture is not waiting for an interaction result");
    }
    if (result.effect !== "CONTEXT_ONLY" || result.expected_revision !== item.expected_revision) {
      throw new Error("fixture interaction result does not match the expected revision");
    }
    state.position += 1;
    state.submittedKeys.add(result.request_key);
    state.status = "STREAMING";
    return { accepted: true, duplicate: false };
  }

  async cancelModelTurn(handle: TurnHandle, reason: CancelReason): Promise<CancelOutcome> {
    const state = this.turns.get(handle.requestKey);
    if (state) {
      state.cancelled = true;
      state.status = "CANCELLED";
    }
    return { requested_by: reason, provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: null };
  }

  async getTurnStatus(handle: TurnHandle): Promise<TurnStatus> {
    const state = this.turns.get(handle.requestKey);
    if (!state) return { state: "UNKNOWN", last_sequence: 0, resumable: false, capability_revision: "cap_rev_0001" };
    return { state: state.status, last_sequence: state.lastSequence, resumable: state.lostAwaitingResume, capability_revision: "cap_rev_0001" };
  }

  async resumeTurn(req: ResumeTurnRequest): Promise<TurnHandle> {
    const state = this.turns.get(req.request_key);
    if (!state) throw new Error("fixture has no such turn");
    if (state.lostAwaitingResume) {
      state.lostAwaitingResume = false;
      state.position += 1; // past the resume marker; the replay follows verbatim
    }
    return state.handle;
  }

  private state(handle: TurnHandle): ReplayState {
    const state = this.turns.get(handle.requestKey);
    if (!state) throw new Error("fixture has no such turn");
    return state;
  }

  private load(name: string): TranscriptItem[] {
    const override = this.overrides[name];
    if (override) return structuredClone(override) as TranscriptItem[];
    const safe = (FIXTURE_TRANSCRIPTS as readonly string[]).includes(name) ? name : "plain_text";
    return JSON.parse(readFileSync(join(this.dir, `transcript_${safe}.json`), "utf8")) as TranscriptItem[];
  }
}
