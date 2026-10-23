/**
 * S8-B1 · bridge conformance harness (DX-243, H:605, HF-V1-05, HF-V11-32).
 *
 * `runConformance(label, makePort)` runs the 10 canonical transcripts, the 6
 * cache cases, the 4 scripted error transcripts of
 * `packages/contracts/ai-native/provider/fixtures/` and the capability
 * fixture through the validating boundary (`ValidatingBridge`), then through
 * the real gateway on the in-memory store with `FEATURE_AI_NATIVE_PROVIDER`
 * on, and compares the persisted public events with the S7 path (flag off,
 * raw port). `ScriptedBridge` is the test-only double the negative cases and
 * the provider spec drive; `providerHarness` wires the services the way
 * `ai-native.module.ts` does, without Nest.
 *
 * A port under test receives transcripts by key (`makePort(transcripts)`);
 * the fixture lane hands them to `FixtureBridge`, a registered adapter (lane
 * `provider`, NOT_RUN until BR-10) ignores them and only the unscripted
 * checks run. No network, no PortalUser, no secret in any fixture.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type {
  AgentBridgePort,
  BridgeEvent,
  BridgeRequest,
  CancelOutcome,
  CancelReason,
  CapabilitiesQuery,
  InteractionResult,
  ResumeTurnRequest,
  StreamTurnOptions,
  SubmitAck,
  ToolResult,
  TurnHandle,
  TurnStatus,
} from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR, FixtureBridge, FIXTURE_TRANSCRIPTS } from "../src/ai-native/bridge/fixture-bridge";
import { BridgeStreamLostError } from "../src/ai-native/bridge/port";
import { AiNativeClock } from "../src/ai-native/clock";
import type { ControlApiConfig } from "../src/config";
import { providerBridge } from "../src/ai-native/ai-native.module";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { BridgeCapabilitiesSchema, BridgeEventSchema } from "../src/ai-native/provider/bridge.schemas";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import { AiNativeProviderGateway } from "../src/ai-native/provider/gateway-hooks";
import { AiNativeProviderAxisService } from "../src/ai-native/provider/provider.axis";
import { AiNativeProviderMemoryStore } from "../src/ai-native/provider/provider.memory-store";
import { AiNativeProviderService } from "../src/ai-native/provider/provider.service";
import { ValidatingBridge, type BridgeOrigin } from "../src/ai-native/provider/validating-bridge";
import { AiNativeEventSchema, type AiNativeEvent, type AiNativeSessionMode } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";

export type TranscriptItem = Record<string, unknown> & { schema_version: string };

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
export const BRIDGE_FIXTURE_DIR = DEFAULT_FIXTURE_DIR;
export const PROVIDER_FIXTURE_DIR = resolve(contractsRoot, "ai-native/provider/fixtures");
export const CACHE_CASES = ["cache_CACHE_OPTION_REJECTED", "cache_COLD_WRITE", "cache_NO_CACHE_SUPPORT", "cache_PARTIAL_READ", "cache_USAGE_NOT_REPORTED", "cache_WARM_READ"] as const;
export const ERROR_TRANSCRIPTS = ["transcript_auth_revoked", "transcript_capability_unsupported", "transcript_context_too_large", "transcript_provider_unavailable"] as const;

export function loadBridgeFixture<T = TranscriptItem[]>(name: string): T {
  return JSON.parse(readFileSync(resolve(BRIDGE_FIXTURE_DIR, `${name}.json`), "utf8")) as T;
}

export function loadProviderFixture<T = TranscriptItem[]>(name: string): T {
  return JSON.parse(readFileSync(resolve(PROVIDER_FIXTURE_DIR, `${name}.json`), "utf8")) as T;
}

export function providerFixtureNames(prefix: string): string[] {
  return readdirSync(PROVIDER_FIXTURE_DIR).filter((file) => file.startsWith(prefix) && file.endsWith(".json")).map((file) => file.replace(/\.json$/, "")).sort();
}

const isEvent = (item: TranscriptItem) => item.schema_version === "ai_native.agent_bridge.event.v1";
const isRequest = (item: TranscriptItem) => item.schema_version === "ai_native.agent_bridge.request.v1";
const isSubmission = (item: TranscriptItem) =>
  item.schema_version === "ai_native.agent_bridge.tool_result.v1" || item.schema_version === "ai_native.agent_bridge.interaction_result.v1";

// ---------------------------------------------------------------- ScriptedBridge

export interface ScriptedBridgeOptions {
  /** The capability document (default: the canonical fixture); a function may throw. */
  capabilities?: unknown | (() => unknown);
  /** Answer of every submit (default `{ accepted: true, duplicate: false }`). */
  ack?: unknown;
  /** Answer of `cancelModelTurn` (default CONFIRMED, model turn only). */
  cancelOutcome?: unknown;
  /** Wait for the abort signal once the script is exhausted (a live turn Stop can hit). */
  hangAtEnd?: boolean;
}

interface ScriptState {
  handle: TurnHandle;
  items: TranscriptItem[];
  scriptTurn: string | null;
  position: number;
  lost: boolean;
  cancelled: boolean;
}

/**
 * Test-only bridge double. A script is a transcript (request, events, tool or
 * interaction results): it streams events until a submission is due, a
 * request item mid-script marks a lost stream (resume skips it), and items
 * are yielded as written (a negative probe stays malformed). Top-level ids
 * equal to the script's own turn are rewritten to the live handle.
 */
export class ScriptedBridge implements AgentBridgePort {
  readonly calls: string[] = [];
  readonly cancels: CancelReason[] = [];
  readonly requests: BridgeRequest[] = [];
  readonly capabilityQueries: CapabilitiesQuery[] = [];
  readonly submittedTools: ToolResult[][] = [];
  readonly submittedInteractions: InteractionResult[] = [];
  private readonly turns = new Map<string, ScriptState>();

  constructor(
    private readonly script: readonly unknown[] | ((request: BridgeRequest) => readonly unknown[]),
    private readonly options: ScriptedBridgeOptions = {},
  ) {}

  /** Bridge methods called so far, without capability reads. */
  turnCalls(): string[] {
    return this.calls.filter((call) => call !== "getCapabilities");
  }

  async getCapabilities(query: CapabilitiesQuery): Promise<never> {
    this.calls.push("getCapabilities");
    this.capabilityQueries.push(query);
    const source = this.options.capabilities;
    const value = typeof source === "function" ? (source as () => unknown)() : source ?? loadBridgeFixture("capabilities");
    return structuredClone(value) as never;
  }

  async startTurn(request: BridgeRequest): Promise<TurnHandle> {
    this.calls.push("startTurn");
    this.requests.push(request);
    const items = structuredClone(typeof this.script === "function" ? this.script(request) : this.script) as TranscriptItem[];
    const handle: TurnHandle = { turnId: request.turn_id, attemptId: request.attempt_id, requestKey: request.request_key };
    const first = items[0];
    this.turns.set(request.request_key, {
      handle,
      items,
      scriptTurn: first && isRequest(first) ? String(first.turn_id) : null,
      position: first && isRequest(first) ? 1 : 0,
      lost: false,
      cancelled: false,
    });
    return handle;
  }

  async *streamTurn(handle: TurnHandle, options: StreamTurnOptions = {}): AsyncIterable<BridgeEvent> {
    this.calls.push("streamTurn");
    const state = this.state(handle);
    if (state.lost) throw new BridgeStreamLostError("scripted stream lost; resume first");
    while (state.position < state.items.length) {
      if (state.cancelled || options.signal?.aborted) return;
      const item = state.items[state.position];
      if (isRequest(item)) {
        state.lost = true;
        throw new BridgeStreamLostError("scripted stream lost");
      }
      if (isSubmission(item)) return;
      state.position += 1;
      yield (item.turn_id === state.scriptTurn ? { ...item, turn_id: handle.turnId, attempt_id: handle.attemptId } : item) as unknown as BridgeEvent;
    }
    if (this.options.hangAtEnd && !options.signal?.aborted) {
      await new Promise<void>((resolveAbort) => options.signal?.addEventListener("abort", () => resolveAbort(), { once: true }));
    }
  }

  async submitToolResults(handle: TurnHandle, results: readonly ToolResult[]): Promise<SubmitAck> {
    this.calls.push("submitToolResults");
    this.submittedTools.push([...results]);
    const state = this.state(handle);
    while (state.position < state.items.length && state.items[state.position].schema_version === "ai_native.agent_bridge.tool_result.v1") state.position += 1;
    return structuredClone(this.options.ack ?? { accepted: true, duplicate: false }) as SubmitAck;
  }

  async submitInteractionResult(handle: TurnHandle, result: InteractionResult): Promise<SubmitAck> {
    this.calls.push("submitInteractionResult");
    this.submittedInteractions.push(result);
    const state = this.state(handle);
    if (state.items[state.position]?.schema_version === "ai_native.agent_bridge.interaction_result.v1") state.position += 1;
    return structuredClone(this.options.ack ?? { accepted: true, duplicate: false }) as SubmitAck;
  }

  async cancelModelTurn(handle: TurnHandle, reason: CancelReason): Promise<CancelOutcome> {
    this.calls.push("cancelModelTurn");
    this.cancels.push(reason);
    const state = this.turns.get(handle.requestKey);
    if (state) state.cancelled = true;
    return structuredClone(this.options.cancelOutcome
      ?? { requested_by: reason, provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: null }) as CancelOutcome;
  }

  async getTurnStatus(): Promise<TurnStatus> {
    this.calls.push("getTurnStatus");
    return { state: "UNKNOWN", last_sequence: 0, resumable: false, capability_revision: "cap_rev_0001" };
  }

  async resumeTurn(request: ResumeTurnRequest): Promise<TurnHandle> {
    this.calls.push("resumeTurn");
    this.requests.push(request);
    const state = this.turns.get(request.request_key);
    if (!state) throw new Error("scripted bridge has no such turn");
    if (state.lost) {
      state.lost = false;
      state.position += 1;
    }
    return state.handle;
  }

  private state(handle: TurnHandle): ScriptState {
    const state = this.turns.get(handle.requestKey);
    if (!state) throw new Error("scripted bridge has no such turn");
    return state;
  }
}

// ---------------------------------------------------------------- boundary driver

export interface BoundaryRun {
  events: BridgeEvent[];
  resumes: number;
  /** The error that ended the drive (a second stream loss, a refused request), or null. */
  error: unknown;
}

/**
 * Drive one transcript through `bridge` as the gateway would: start, stream
 * from the last sequence, resume once on a lost stream, submit the
 * transcript's tool / interaction results when the turn waits for them.
 */
export async function driveBoundary(bridge: AgentBridgePort, transcript: readonly TranscriptItem[], messageBundleRef?: string): Promise<BoundaryRun> {
  const request = { ...transcript[0], ...(messageBundleRef ? { message_bundle_ref: messageBundleRef } : {}) } as unknown as BridgeRequest;
  const submissions = transcript.filter(isSubmission);
  const events: BridgeEvent[] = [];
  let last = 0;
  let resumes = 0;
  let next = 0;
  let handle: TurnHandle;
  try {
    handle = await bridge.startTurn(request);
  } catch (error) {
    return { events, resumes, error };
  }
  for (let guard = 0; guard < 16; guard += 1) {
    try {
      for await (const event of bridge.streamTurn(handle, { afterSequence: last })) {
        if (event.sequence <= last) continue; // a byte-identical replay after a resume
        events.push(event);
        last = event.sequence;
      }
    } catch (error) {
      if (error instanceof BridgeStreamLostError && resumes < 1) {
        resumes += 1;
        handle = await bridge.resumeTurn({ ...request, resume: { after_sequence: last, reason: "STREAM_LOST" } });
        continue;
      }
      return { events, resumes, error };
    }
    const tail = events[events.length - 1];
    const waiting = tail?.type === "turn.completed" ? tail.payload.terminal_reason : null;
    const rewrite = (item: TranscriptItem) => ({ ...item, turn_id: handle.turnId, attempt_id: handle.attemptId });
    try {
      if (waiting === "AWAITING_TOOL_RESULTS") {
        const batch: TranscriptItem[] = [];
        while (submissions[next]?.schema_version === "ai_native.agent_bridge.tool_result.v1") batch.push(submissions[next++]);
        await bridge.submitToolResults(handle, batch.map(rewrite) as unknown as ToolResult[]);
        continue;
      }
      if (waiting === "AWAITING_INTERACTION" && submissions[next]) {
        await bridge.submitInteractionResult(handle, rewrite(submissions[next++]) as unknown as InteractionResult);
        continue;
      }
    } catch (error) {
      return { events, resumes, error };
    }
    break;
  }
  return { events, resumes, error: null };
}

/** The events a transcript means to deliver: first occurrence per sequence, in order. */
export function expectedEvents(transcript: readonly TranscriptItem[]): TranscriptItem[] {
  const seen = new Set<number>();
  return transcript.filter(isEvent).filter((item) => {
    const sequence = Number(item.sequence);
    if (seen.has(sequence)) return false;
    seen.add(sequence);
    return true;
  });
}

// ---------------------------------------------------------------- service harness

export class StepClock extends AiNativeClock {
  constructor(public t = 1_792_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

export interface ProviderHarnessOptions {
  /** FEATURE_AI_NATIVE_PROVIDER (default true). */
  provider?: boolean;
  /** The inner (S7) port; default `FixtureBridge` with `transcripts`. */
  port?: AgentBridgePort;
  transcripts?: Record<string, readonly unknown[]>;
  policy?: string;
  defaultProfile?: string;
  ttlMs?: number;
  timeoutMs?: number;
  /** FEATURE_AI_NATIVE_PROVIDER_ADAPTER with this adapter (null = none registered). */
  adapter?: AgentBridgePort | null;
}

export type ProviderHarness = ReturnType<typeof providerHarness>;

export const ACTOR_A = { actorUserId: "usr_prov_a" };
export const ACTOR_B = { actorUserId: "usr_prov_b" };
export const WS = "ws_prov";

/** The S8 services wired as `ai-native.module.ts` binds them (memory stores, no Nest). */
export function providerHarness(options: ProviderHarnessOptions = {}) {
  const store = new AiNativeMemoryStore();
  store.addMember(WS, ACTOR_A.actorUserId);
  store.addMember(WS, ACTOR_B.actorUserId);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const config = {
    FEATURE_AI_NATIVE: "true",
    FEATURE_AI_NATIVE_PROVIDER: options.provider === false ? "false" : "true",
    FEATURE_AI_NATIVE_PROVIDER_ADAPTER: options.adapter !== undefined ? "true" : "false",
    FEATURE_AI_NATIVE_FIXTURE_BRIDGE: options.adapter !== undefined ? "false" : "true",
    AI_NATIVE_EGRESS_POLICY: options.policy ?? "",
    AI_NATIVE_DEFAULT_MODEL_PROFILE: options.defaultProfile ?? "",
    AI_NATIVE_CAPABILITY_TTL_MS: options.ttlMs ?? 60_000,
    AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: options.timeoutMs ?? 15_000,
  } as unknown as ControlApiConfig;
  const inner = options.port ?? new FixtureBridge({ transcripts: options.transcripts });
  const bridge = providerBridge(config, options.adapter ?? null, inner);
  const providerStore = new AiNativeProviderMemoryStore(store);
  const actorContexts = new AiNativeActorContextService(providerStore);
  const capabilities = new AiNativeCapabilityService(bridge, actorContexts, clock, config);
  const providerGateway = new AiNativeProviderGateway(capabilities, providerStore, clock);
  const tools = new AiNativeToolExecutor(null);
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools, providerGateway);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" } as never);
  const axis = new AiNativeProviderAxisService(providerStore, capabilities);
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, null, axis);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
  const provider = new AiNativeProviderService(store, providerStore, capabilities, fanout, clock);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const createSession = async (actor = ACTOR_A, mode: AiNativeSessionMode = "ASK") =>
    (await sessions.create(actor, { workspace_id: WS, mode, idempotency_key: key("create") }, WS)).session;
  const send = async (sessionId: string, text: string, actor = ACTOR_A, mode: AiNativeSessionMode = "ASK") => {
    const snap = await sessions.snapshot(actor, sessionId, null);
    return messages.send(actor, sessionId, { client_message_id: key("msg"), idempotency_key: key("send"), text, mode, context_revision: snap.body.context.revision });
  };
  const activity = async (sessionId: string, actor = ACTOR_A): Promise<AiNativeEvent[]> =>
    (await sessions.activity(actor, sessionId, { after_seq: 0, limit: 200 })).body.items;
  const snapshot = async (sessionId: string, actor = ACTOR_A) => (await sessions.snapshot(actor, sessionId, null)).body;
  return { store, clock, fanout, config, inner, bridge, providerStore, actorContexts, capabilities, providerGateway, tools, gateway, worker, axis, sessions, messages, provider,
    key, createSession, send, activity, snapshot };
}

/** Answer the waiting interaction (if any) with its first option and drain again. */
export async function answerWaiting(h: ProviderHarness): Promise<void> {
  const waiting = Object.values(h.store.state.interactions).find((row) => row.status === "AWAITING_USER");
  if (!waiting) return;
  const question = (waiting.card as { questions: Array<{ id: string; options: Array<{ id: string }> }> }).questions[0];
  await h.messages.reply(ACTOR_A, waiting.interaction_id, {
    revision: waiting.revision, answers: [{ question_id: question.id, option_ids: [question.options[0].id], free_text: null }], skipped: false,
    idempotency_key: h.key("reply"),
  });
  await h.worker.drain();
}

/** One transcript end to end through the gateway; the comparable outcome (public event types, attempt states, task state). */
export async function gatewayOutcome(h: ProviderHarness, directive: string): Promise<{ types: string[]; attempts: string[]; task: string; events: AiNativeEvent[] }> {
  const session = await h.createSession();
  await h.send(session.session_id, directive);
  await h.worker.drain();
  await answerWaiting(h);
  const events = await h.activity(session.session_id);
  return {
    types: events.map((event) => event.type),
    attempts: Object.values(h.store.state.attempts).map((row) => row.status),
    task: Object.values(h.store.state.tasks)[0]?.state ?? "NONE",
    events,
  };
}

// ---------------------------------------------------------------- the suite

export type MakePort = (transcripts: Record<string, readonly unknown[]>) => AgentBridgePort;

export interface ConformanceOptions {
  /** False for a live adapter: only the capability and unscripted checks run. */
  scripted?: boolean;
  origin?: BridgeOrigin;
}

const boundary = (port: AgentBridgePort, origin: BridgeOrigin) => new ValidatingBridge(port, { timeoutMs: 15_000, origin, logger: { warn: () => undefined } });

/** The transcript key a FixtureBridge override answers (`message_bundle_ref …:fixture.<key>`). */
const keyOf = (name: string) => name.replace(/^transcript_/, "").toLowerCase();

export function runConformance(label: string, makePort: MakePort, options: ConformanceOptions = {}): void {
  const origin = options.origin ?? "FIXTURE";
  const scripted = options.scripted !== false;

  describe(`bridge conformance · ${label}`, () => {
    it("capabilities pass the zod mirror and the boundary, with a compatible contract and no auto-approved tool", async () => {
      const port = makePort({});
      const raw = await port.getCapabilities({ connectionRef: "default", actorContextRef: "actor_context:conformance" });
      expect(BridgeCapabilitiesSchema.safeParse(raw).success).toBe(true);
      const caps = await boundary(port, origin).getCapabilities({ connectionRef: "default", actorContextRef: "actor_context:conformance" });
      expect(caps.contract.contract_version.split(".")[0]).toBe("1");
      expect(caps.built_in_tools_policy).toMatchObject({ auto_approved_tools: [], business_tools_via_gateway_only: true });
    });

    if (!scripted) return;

    const transcripts: Array<[string, () => TranscriptItem[]]> = [
      ...FIXTURE_TRANSCRIPTS.map((name) => [`transcript_${name}`, () => loadBridgeFixture(`transcript_${name}`)] as [string, () => TranscriptItem[]]),
      ...CACHE_CASES.map((name) => [name, () => loadBridgeFixture(name)] as [string, () => TranscriptItem[]]),
      ...ERROR_TRANSCRIPTS.map((name) => [name, () => loadProviderFixture(name)] as [string, () => TranscriptItem[]]),
    ];

    it("covers 10 canonical transcripts, 6 cache cases and 4 scripted error transcripts", () => {
      expect(FIXTURE_TRANSCRIPTS).toHaveLength(10);
      expect(transcripts).toHaveLength(20);
      expect(providerFixtureNames("transcript_")).toEqual([...ERROR_TRANSCRIPTS]);
    });

    for (const [name, load] of transcripts) {
      it(`${name}: the boundary delivers every event once, contiguous, typed, ending as the transcript ends`, async () => {
        const items = load();
        const key = keyOf(name);
        const run = await driveBoundary(boundary(makePort({ [key]: items }), origin), items, `message_bundle_ref:fixture.${key}`);
        expect(run.error).toBeNull();
        const expected = expectedEvents(items);
        expect(run.events.map((event) => event.event_id)).toEqual(expected.map((item) => item.event_id));
        run.events.forEach((event, index) => {
          expect(BridgeEventSchema.safeParse(event).success, `${name} #${index}`).toBe(true);
          expect(event.sequence).toBe(index + 1);
          expect(event.event_id.startsWith("boundary.")).toBe(false);
        });
        expect(run.resumes).toBe(items.slice(1).some(isRequest) ? 1 : 0);
      });

      it(`${name}: the gateway behind the boundary persists what the S7 gateway persists`, async () => {
        const items = load();
        const known = (FIXTURE_TRANSCRIPTS as readonly string[]).includes(keyOf(name)) ? keyOf(name) : null;
        const overrides = known ? { [known]: items } : { plain_text: items };
        const directive = known ? `fixture:${known} conformance` : "conformance";
        const s7 = providerHarness({ provider: false, port: makePort(overrides) });
        const s8 = providerHarness({ provider: true, port: makePort(overrides) });
        const before = await gatewayOutcome(s7, directive);
        const after = await gatewayOutcome(s8, directive);
        for (const event of after.events) expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
        expect(after.types).toEqual(before.types);
        expect(after.attempts).toEqual(before.attempts);
        expect(after.task).toBe(before.task);
        // DX-237: every attempt that reached the bridge has exactly one binding.
        expect(s8.providerStore.state.bindings.map((row) => row.attempt_id).sort()).toEqual(Object.keys(s8.store.state.attempts).sort());
      });
    }
  });
}
