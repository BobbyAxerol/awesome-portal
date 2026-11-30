import { createHash } from "node:crypto";

import {
  BRIDGE_SCHEMA_VERSIONS, type AgentBridgePort, type BridgeErrorV1, type BridgeEvent,
  type BridgeEventPayloadMapV1, type BridgeEventType, type BridgeRequest, type CancelReason,
  type Capabilities, type CapabilitiesQuery, type InteractionResult, type ResumeTurnRequest,
  type StreamTurnOptions, type SubmitAck, type ToolResult, type TurnHandle, type TurnStatus,
  type UsageReceiptV1,
} from "../contract";
import { BridgeUnavailableError } from "../port";
import { sha256Digest } from "../../context/canonical";
import { pullContent, type AiNativeContentPullPort } from "../../provider/content-port";
import { BridgeEventSchema, BridgeInteractionResultSchema, BridgeRequestSchema, BridgeToolResultSchema } from "../../provider/bridge.schemas";
import { AiNativeContextMaterializationSchema } from "../../provider/materializer.contract";
import { ProviderConnections, type ProviderConnection } from "./connections";
import { maximumRequestSpend, usdUnits } from "./budget";
import { readSse } from "./sse";
import { ENDPOINTS, nativeRequest, usageQuantities, WireDecoder, WireError, type Json } from "./wire";
import { AnthropicReadSession, type AnthropicSessionState } from "./anthropic-tools";
import type { ProviderJournal } from "./journal";

export const PROVIDER_BRIDGE_VERSION = "anpi-p5.2";
export const PROVIDER_CONTRACT_VERSION = "1.1.0";
const MAPPING_VERSION = "anpi-p5.usage.1";
const opaque = (prefix: string, value: string) => `${prefix}:${createHash("sha256").update(value).digest("hex")}`;

function failure(code: BridgeErrorV1["code"], dispatched = false): BridgeErrorV1 {
  return {
    schema_version: "ai_native.agent_bridge.error.v1", code, retryable: false,
    consumer_action: dispatched ? "RECONCILE_RECEIPTS_FIRST" : code === "AUTH_REVOKED" ? "RECONNECT_CONNECTION" : "NONE",
    side_effect_state: dispatched ? "UNKNOWN" : "NONE_DISPATCHED", auto_fallback: false,
    message_safe: "The provider turn could not be completed under the current connection policy.",
  };
}
class Denied extends Error {
  constructor(readonly error: BridgeErrorV1) { super("Provider policy refused the turn."); }
}
interface Turn {
  request: BridgeRequest; fingerprint: string; handle: TurnHandle;
  controller: AbortController; consumed: boolean; dispatched: boolean;
  sequence: number; state: TurnStatus["state"]; cancel: CancelReason | null;
  final: boolean; providerRef: string | null; connection: ProviderConnection | null;
  lastUsage: UsageReceiptV1 | null;
  step: number; streaming: boolean; submitting: boolean; resuming: boolean; usageRevision: number;
  readSession: AnthropicReadSession | null; toolResultsCommitted: boolean;
  events: BridgeEvent[]; replayAfter: number | null;
  continuation: "NONE" | "TOOL_RESULTS" | "INTERACTION_RESULT";
  dispatchState: "READY" | "IN_FLIGHT" | "SAFE_POINT" | "TERMINAL" | "UNKNOWN";
  suspendedUntil: number | null;
  contextDigest: string | null;
}
export interface ProviderAdapterOptions {
  connections: ProviderConnections;
  content: AiNativeContentPullPort;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  journal?: ProviderJournal;
}

const toolCallingEnabled = (c: ProviderConnection) => !!(c.read_tools_enabled || c.interactions_enabled || c.proposals_enabled || c.experiments_enabled || c.reviews_enabled);
const capabilityRevision = (c: ProviderConnection, durable = false) => opaque("capability", `${PROVIDER_BRIDGE_VERSION}:${c.policy_revision}:${!!c.read_tools_enabled}:${!!c.interactions_enabled}:${!!c.proposals_enabled}:${!!c.experiments_enabled}:${!!c.reviews_enabled}:${c.anthropic_thinking ?? "provider-default"}:${durable}`);

/** Bounded stepwise exchanges. Journal replay never reissues an uncertain native request. */
export class NativeProviderBridge implements AgentBridgePort {
  private readonly turns = new Map<string, Turn>();
  private readonly reservations = new Map<string, { requests: number; usd: bigint }>();
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private journalUnavailable = false;
  constructor(private readonly options: ProviderAdapterOptions) {
    this.fetcher = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 120_000) throw new Error("Invalid provider timeout.");
    this.restore();
  }

  private persist(): void {
    if (this.journalUnavailable) throw new BridgeUnavailableError("The provider journal requires reconciliation.");
    if (!this.options.journal) return;
    try {
      this.options.journal.save({ schema_version: "anpi.provider_state.v1",
        reservations: [...this.reservations].map(([key, value]) => [key, { requests: value.requests, usd: value.usd.toString() }]),
        turns: [...this.turns.values()].map(t => {
          const { controller: _controller, streaming: _streaming, submitting: _submitting, resuming: _resuming, replayAfter: _replay, readSession, ...state } = t;
          return { ...state, readSession: readSession?.snapshot() ?? null };
        }),
      });
    } catch { this.journalUnavailable = true; throw new BridgeUnavailableError("The provider journal requires reconciliation."); }
  }
  private restore(): void {
    if (!this.options.journal) return;
    try {
      const value = this.options.journal.load() as { schema_version: string; reservations: [string, { requests: number; usd: string }][]; turns: Array<Omit<Turn, "controller" | "streaming" | "submitting" | "resuming" | "replayAfter" | "readSession"> & { readSession: AnthropicSessionState | null }> } | null;
      if (value === null) return;
      if (value.schema_version !== "anpi.provider_state.v1" || !Array.isArray(value.turns) || value.turns.length > 128
        || !Array.isArray(value.reservations) || value.reservations.length > 128) throw new Error("Invalid journal.");
      for (const [key, entry] of value.reservations) {
        if (typeof key !== "string" || this.reservations.has(key) || !Number.isSafeInteger(entry.requests) || entry.requests < 0
          || entry.requests > 100 || !/^[0-9]{1,30}$/.test(entry.usd)) throw new Error("Invalid journal.");
        this.reservations.set(key, { requests: entry.requests, usd: BigInt(entry.usd) });
      }
      for (const saved of value.turns) {
        const request = BridgeRequestSchema.parse(saved.request) as BridgeRequest;
        if (request.resume || request.request_key !== `${request.turn_id}:${request.attempt_id}`
          || sha256Digest(request) !== saved.fingerprint || this.turns.has(request.request_key)
          || saved.handle.requestKey !== request.request_key || saved.handle.turnId !== request.turn_id || saved.handle.attemptId !== request.attempt_id
          || !Array.isArray(saved.events) || saved.events.length > 2048 || saved.events.length !== saved.sequence
          || !Number.isSafeInteger(saved.step) || saved.step < 0 || saved.step > 8
          || !["READY", "IN_FLIGHT", "SAFE_POINT", "TERMINAL", "UNKNOWN"].includes(saved.dispatchState)) throw new Error("Invalid journal.");
        for (const [index, event] of saved.events.entries()) {
          BridgeEventSchema.parse(event);
          if (event.sequence !== index + 1 || event.turn_id !== request.turn_id || event.attempt_id !== request.attempt_id) throw new Error("Invalid journal.");
        }
        const t: Turn = { ...saved, controller: new AbortController(), streaming: false, submitting: false, resuming: false, replayAfter: null,
          readSession: saved.readSession ? new AnthropicReadSession(saved.handle, null, undefined, saved.readSession) : null };
        if (t.dispatchState === "IN_FLIGHT") { t.dispatchState = "UNKNOWN"; t.state = "UNKNOWN"; t.consumed = true; }
        this.turns.set(request.request_key, t);
      }
    } catch {
      this.options.journal.close(); throw new BridgeUnavailableError("The provider journal requires reconciliation.");
    }
  }
  onModuleDestroy(): void {
    for (const t of this.turns.values()) t.controller.abort();
    this.journalUnavailable = true; this.options.journal?.close();
  }

  async getCapabilities(query: CapabilitiesQuery): Promise<Capabilities> {
    if (this.journalUnavailable) throw new BridgeUnavailableError();
    const c = await this.options.connections.scoped(query.connectionRef, query.actorContextRef);
    if (!c || c.auth_mode !== "SERVER_HELD_API_KEY") throw new BridgeUnavailableError();
    // Configured connectivity is not an authentication probe or native qualification.
    return {
      schema_version: "ai_native.agent_bridge.capabilities.v1", bridge_version: PROVIDER_BRIDGE_VERSION,
      contract: { contract_version: PROVIDER_CONTRACT_VERSION, supported_schema_versions: Object.values(BRIDGE_SCHEMA_VERSIONS),
        accepts_context_delivery_plan: true, exchange_loop_mode: "STEPWISE_CONTINUATION" },
      policy_revision: c.policy_revision, capability_revision: capabilityRevision(c, !!this.options.journal),
      connections: [{ connection_ref: c.connection_ref, state: c.state, auth_mode: c.auth_mode,
        billing_mode: "METERED_API", connection_owner: c.connection_owner }],
      model_profiles: [{ model_profile_ref: c.model_profile_ref, provider: c.provider, model: c.model,
        transport: c.provider === "openai" ? "responses-sse" : c.provider === "anthropic" ? "messages-sse" : "chat-completions-sse",
        auth_mode: c.auth_mode, billing_mode: "METERED_API", connection_owner: c.connection_owner,
        capability_revision: capabilityRevision(c, !!this.options.journal), runtime_label: "REAL_PROVIDER",
        features: { streaming: true, tool_calling: toolCallingEnabled(c), parallel_tool_calls: false, images: false, files: false,
          resume: this.options.journal && c.provider === "anthropic" ? "REPLAY_FROM_SEQUENCE" : "UNSUPPORTED", cancel: "BEST_EFFORT", max_suspend_seconds: c.interactions_enabled ? 3600 : null },
        limits: { max_context_tokens: null, max_output_tokens: c.dispatch_grant?.max_output_tokens ?? null, max_tool_calls_per_step: toolCallingEnabled(c) ? 1 : 0 },
        cache: { support: "UNKNOWN", resolved_for: { model: c.model,
          transport: c.provider === "openai" ? "responses-sse" : c.provider === "anthropic" ? "messages-sse" : "chat-completions-sse",
          auth_mode: c.auth_mode, billing_mode: "METERED_API", bridge_version: PROVIDER_BRIDGE_VERSION },
          options_resolved_by: "PROVIDER_ADAPTER", write_category: "UNKNOWN", usage_reporting: "PARTIAL", isolation_scope: "UNKNOWN" },
        usage: { usage_schema_ref: BRIDGE_SCHEMA_VERSIONS.usageReceipt, mapping_version: MAPPING_VERSION, cost_reported: false } }],
      built_in_tools_policy: { sdk_shell: "DISABLED", sdk_file_write: "DISABLED", sdk_network: "DISABLED",
        auto_approved_tools: [], business_tools_via_gateway_only: true },
    };
  }

  async startTurn(input: BridgeRequest): Promise<TurnHandle> {
    if (this.journalUnavailable || Buffer.byteLength(JSON.stringify(input)) > 262144) throw new BridgeUnavailableError();
    const parsed = BridgeRequestSchema.safeParse(input);
    if (!parsed.success || input.resume || (input.context_delivery_plan?.blocks.length ?? 0) > 32
      || input.request_key !== `${input.turn_id}:${input.attempt_id}`) throw new BridgeUnavailableError();
    // The runtime schema proves blocks.min(1); TypeScript's mirror uses a tuple.
    const request = parsed.data as BridgeRequest;
    const fingerprint = sha256Digest(request);
    const previous = this.turns.get(request.request_key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new BridgeUnavailableError();
      return { ...previous.handle };
    }
    // No eviction of idempotency records inside a process. Capacity exhaustion refuses new work.
    if (this.turns.size >= 128) throw new BridgeUnavailableError();
    const handle = { turnId: request.turn_id, attemptId: request.attempt_id, requestKey: request.request_key };
    this.turns.set(request.request_key, { request, fingerprint, handle, controller: new AbortController(),
      consumed: false, dispatched: false, sequence: 0, state: "STREAMING", cancel: null,
      final: false, providerRef: null, connection: null, lastUsage: null, step: 0,
      streaming: false, submitting: false, resuming: false, usageRevision: 0, readSession: null, toolResultsCommitted: false,
      events: [], replayAfter: null, continuation: "NONE", dispatchState: "READY", suspendedUntil: null, contextDigest: null });
    this.persist();
    return { ...handle };
  }

  private turn(handle: TurnHandle): Turn | null {
    const t = this.turns.get(handle.requestKey);
    return t && t.handle.turnId === handle.turnId && t.handle.attemptId === handle.attemptId ? t : null;
  }
  private event<K extends BridgeEventType>(t: Turn, type: K, payload: BridgeEventPayloadMapV1[K]): BridgeEvent {
    if (this.options.journal && t.events.length >= 2048) throw new BridgeUnavailableError("Provider event capacity reached; reconcile before continuing.");
    const sequence = ++t.sequence;
    const event = { schema_version: "ai_native.agent_bridge.event.v1", event_id: opaque("event", `${t.handle.requestKey}:${sequence}`),
      turn_id: t.handle.turnId, attempt_id: t.handle.attemptId, sequence, step_index: t.step, type, payload } as BridgeEvent;
    if (this.options.journal) t.events.push(structuredClone(event));
    this.persist();
    return event;
  }
  private safeFailure(t: Turn, error: BridgeErrorV1): BridgeErrorV1 {
    return t.toolResultsCommitted ? { ...error, side_effect_state: "TOOL_RESULTS_COMMITTED", consumer_action: "RECONCILE_RECEIPTS_FIRST" } : error;
  }
  private async authorized(t: Turn): Promise<ProviderConnection> {
    if (this.journalUnavailable) throw new BridgeUnavailableError();
    const r = t.request;
    const actor = await this.options.connections.actors.resolve(r.actor_context_ref);
    const c = await this.options.connections.scoped(r.connection_ref, r.actor_context_ref);
    if (!actor?.live || actor.actor_context_ref !== r.actor_context_ref || actor.kind !== "ATTEMPT" || actor.attempt_id !== r.attempt_id
      || actor.model_profile_ref !== r.model_profile_ref || !c || c.state !== "CONNECTED") throw new Denied(failure("AUTH_REVOKED", t.dispatched));
    if (c.auth_mode !== "SERVER_HELD_API_KEY" || c.model_profile_ref !== r.model_profile_ref
      || c.policy_revision !== r.policy_revision) throw new Denied(failure("CAPABILITY_UNSUPPORTED", t.dispatched));
    if (t.connection && sha256Digest(c) !== sha256Digest(t.connection)) throw new Denied(failure("AUTH_REVOKED", t.dispatched));
    return c;
  }
  private async admitted(t: Turn): Promise<ProviderConnection> {
    const c = await this.authorized(t), r = t.request;
    const grant = c.dispatch_grant;
    if (!grant || grant.budget_ref !== r.budget_ref || Date.parse(grant.expires_at) <= this.now()
      || maximumRequestSpend(c, this.now()) === null) throw new Denied(failure("QUOTA_EXCEEDED", t.dispatched));
    return c;
  }
  private receipt(t: Turn, c: ProviderConnection, usage: Json, marker: UsageReceiptV1["marker"] = "FINAL"): UsageReceiptV1 {
    const q = usageQuantities(c.provider, usage);
    const known = Object.entries(q).filter(([k]) => k !== "cache_write_buckets").map(([, v]) => v);
    const basis = (n: number | null) => n === null ? "UNKNOWN" as const : "REPORTED" as const;
    const revision = ++t.usageRevision;
    const receipt: UsageReceiptV1 = {
      schema_version: "ai_native.agent_bridge.usage_receipt.v1", receipt_id: opaque("usage", `${t.handle.requestKey}:${revision}`),
      turn_id: t.handle.turnId, attempt_id: t.handle.attemptId, provider_request_ref: t.providerRef!,
      model_profile_ref: c.model_profile_ref, usage_revision: revision, marker, mapping_version: MAPPING_VERSION,
      usage_schema_ref: BRIDGE_SCHEMA_VERSIONS.usageReceipt,
      availability: known.every(v => v === null) ? "NOT_REPORTED" : known.every(v => v !== null) ? "REPORTED" : "PARTIAL",
      cache_outcome: "UNKNOWN", quantities: q,
      category_basis: { ordinary_input: c.provider === "openai" && q.ordinary_input_tokens !== null ? "DERIVED" : basis(q.ordinary_input_tokens),
        cache_read: basis(q.cache_read_input_tokens), cache_write: basis(q.cache_write_input_tokens), output: basis(q.output_tokens) },
      cost: { state: "UNKNOWN", pricing_ref: null }, raw_usage_ref: null,
    };
    t.lastUsage = receipt;
    return receipt;
  }

  async *streamTurn(handle: TurnHandle, options: StreamTurnOptions = {}): AsyncIterable<BridgeEvent> {
    const t = this.turn(handle);
    let replayedThrough: number | null = null;
    if (t?.replayAfter !== null && t?.replayAfter !== undefined) {
      if (t.streaming || t.submitting || t.resuming || options.signal?.aborted || options.afterSequence !== t.replayAfter) throw new BridgeUnavailableError();
      const after = t.replayAfter; t.replayAfter = null; t.streaming = true;
      try {
        for (const event of t.events.filter(e => e.sequence > after)) {
          await this.authorized(t);
          if (options.signal?.aborted) return;
          yield structuredClone(event);
        }
        if (t.dispatchState === "UNKNOWN") {
          t.final = true; t.state = "FAILED"; t.dispatchState = "TERMINAL";
          yield this.event(t, "turn.failed", { error: this.safeFailure(t, {
            ...failure("TIMEOUT", true), consumer_action: "RECONCILE_RECEIPTS_FIRST",
            message_safe: "The prior native request has an unknown outcome; reconcile receipts before a new attempt.",
          }) });
        }
      } catch (error) {
        if (!(error instanceof Denied)) throw error;
        t.final = true; t.state = "FAILED"; t.dispatchState = "TERMINAL";
        yield this.event(t, "turn.failed", { error: this.safeFailure(t, error.error) });
      } finally { t.streaming = false; }
      if (t.final || t.consumed) return;
      replayedThrough = t.sequence;
    }
    if (!t || t.final || t.consumed || t.streaming || t.submitting || t.resuming || (replayedThrough ?? options.afterSequence ?? 0) !== t.sequence) throw new BridgeUnavailableError();
    t.consumed = true; t.streaming = true;
    let stepDone = false;
    const abort = () => { if (!t.final) { t.cancel ??= "USER"; t.controller.abort(); } };
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; t.controller.abort(); }, this.timeoutMs);
    // A deadline includes context pull, scope/key resolution, dispatch and streaming.
    const bounded = async <T>(work: Promise<T>): Promise<T> => {
      if (t.controller.signal.aborted) throw new Error("Provider exchange aborted.");
      let listener: () => void = () => undefined;
      try {
        return await Promise.race([work, new Promise<never>((_, reject) => {
          listener = () => reject(new Error("Provider exchange aborted."));
          t.controller.signal.addEventListener("abort", listener, { once: true });
        })]);
      } finally { t.controller.signal.removeEventListener("abort", listener); }
    };
    try {
      const c = await bounded(this.admitted(t));
      t.connection = c;
      const pulled = await bounded(pullContent(this.options.content, { actor_context_ref: t.request.actor_context_ref,
        turn_id: handle.turnId, attempt_id: handle.attemptId, request_key: handle.requestKey }, t.controller.signal));
      if (!pulled.ok) throw new Denied({ ...pulled.error, message_safe: "The context materializer refused provider egress." });
      const materialized = AiNativeContextMaterializationSchema.parse(pulled.content);
      const { digest, ...contentBody } = materialized;
      if (materialized.request_key !== handle.requestKey || sha256Digest(contentBody) !== digest
        || materialized.blocks.some(b => b.digest !== sha256Digest(b.content))) throw new Denied(failure("CAPABILITY_UNSUPPORTED"));
      const plan = t.request.context_delivery_plan;
      if (plan && (plan.prompt_layout_version !== materialized.prompt_layout_version
        || plan.blocks.length !== materialized.blocks.length || plan.blocks.some((b, i) => b.ref !== materialized.blocks[i].ref
          || b.kind !== materialized.blocks[i].kind || (b.digest && b.digest !== materialized.blocks[i].digest)))) throw new Denied(failure("CAPABILITY_UNSUPPORTED"));
      if (plan?.on_cache_unavailable === "FAIL_TURN") throw new Denied(failure("CAPABILITY_UNSUPPORTED"));
      t.contextDigest ??= digest;
      if (toolCallingEnabled(c) && !t.readSession) t.readSession = new AnthropicReadSession(handle, materialized,
        { reads: !!c.read_tools_enabled, interactions: !!c.interactions_enabled, proposals: !!c.proposals_enabled,
          experiments: !!c.experiments_enabled, reviews: !!c.reviews_enabled });
      const body = JSON.stringify(t.readSession ? t.readSession.request(c, materialized) : nativeRequest(c, materialized));
      if (Buffer.byteLength(body) > c.dispatch_grant!.max_input_bytes) throw new Denied(failure("CONTEXT_TOO_LARGE"));
      const key = await bounded(this.options.connections.custody.apiKey(c));
      if (!key || key.length > 4096 || /[\r\n]/.test(key)) throw new Denied(failure("AUTH_REVOKED"));
      await bounded(this.admitted(t));
      // Credential resolution and scope IO may yield. Re-authorize content at the
      // last egress boundary, with no await between this pull and native dispatch.
      const finalPull = await bounded(pullContent(this.options.content, { actor_context_ref: t.request.actor_context_ref,
        turn_id: handle.turnId, attempt_id: handle.attemptId, request_key: handle.requestKey }, t.controller.signal));
      if (!finalPull.ok) throw new Denied({ ...finalPull.error, message_safe: "The context materializer refused provider egress." });
      const finalMaterialized = AiNativeContextMaterializationSchema.parse(finalPull.content);
      if (sha256Digest(finalMaterialized) !== sha256Digest(materialized)) throw new Denied(failure("CAPABILITY_UNSUPPORTED"));
      const reservation = `${c.connection_ref}:${c.dispatch_grant!.revision}`;
      const used = this.reservations.get(reservation) ?? { requests: 0, usd: 0n };
      const spend = maximumRequestSpend(c, this.now());
      if (spend === null || Date.parse(c.dispatch_grant!.expires_at) <= this.now() || used.requests >= c.dispatch_grant!.max_requests
        || used.usd + spend > usdUnits(c.dispatch_grant!.max_spend_usd)) throw new Denied(failure("QUOTA_EXCEEDED"));
      // Reserve synchronously before dispatch. Network failure never refunds an ambiguous request.
      this.reservations.set(reservation, { requests: used.requests + 1, usd: used.usd + spend });
      if (t.controller.signal.aborted) throw new Error("Provider exchange aborted.");
      const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
      if (c.provider === "anthropic") { headers["x-api-key"] = key; headers["anthropic-version"] = "2023-06-01"; }
      else headers.authorization = `Bearer ${key}`;
      t.dispatched = true;
      t.dispatchState = "IN_FLIGHT";
      this.persist(); // Includes the full reservation, before any network dispatch.
      const response = await bounded(this.fetcher(ENDPOINTS[c.provider], { method: "POST", headers, body,
        redirect: "error", signal: t.controller.signal }));
      if (response.status !== 200 || !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw new Denied(failure(response.status === 401 || response.status === 403 ? "AUTH_REVOKED"
          : response.status === 429 ? "QUOTA_EXCEEDED" : "PROVIDER_UNAVAILABLE", true));
      }
      const decoder = t.readSession ? t.readSession.decoder(c.model) : new WireDecoder(c.provider, c.model);
      const frames = readSse(response.body, t.controller.signal)[Symbol.asyncIterator]();
      try {
        for (;;) {
          const next = await bounded(frames.next());
          if (next.done) break;
          await bounded(this.admitted(t));
          for (const part of decoder.decode(next.value.event, next.value.data)) {
            await bounded(this.admitted(t));
            if (part.kind === "started") {
              t.providerRef = opaque(`provider-${c.provider}`, `${handle.requestKey}:${t.step}:${part.id}`);
              yield this.event(t, "turn.started", { model_profile_ref: c.model_profile_ref, capability_revision: capabilityRevision(c, !!this.options.journal),
                bridge_version: PROVIDER_BRIDGE_VERSION, provider_request_ref: t.providerRef, continuation_of: t.continuation });
            } else if (part.kind === "text") yield this.event(t, "text.delta", { block_index: part.index, text: part.text });
            else if (part.kind === "usage") yield this.event(t, "usage.updated", { receipt: this.receipt(t, c, part.usage, "CUMULATIVE_SNAPSHOT") });
            else {
              const receipt = this.receipt(t, c, part.usage);
              yield this.event(t, "usage.updated", { receipt });
              // Recheck after the consumer persists usage: Stop/revocation can arrive between yields.
              await bounded(this.admitted(t));
              let pending: string[] = [], interactionId: string | null = null;
              let reason: BridgeEventPayloadMapV1["turn.completed"]["terminal_reason"] = part.reason;
              if (part.kind === "read-terminal" && part.reason === "AWAITING_TOOL_RESULTS") {
                const call = t.readSession!.complete(part.blocks, t.step, t.request.task_id);
                if (call.kind === "interaction") {
                  t.state = "AWAITING_INTERACTION"; interactionId = call.id; reason = "AWAITING_INTERACTION";
                  t.suspendedUntil = this.now() + 3_600_000;
                  yield this.event(t, "interaction.requested", call.card);
                } else {
                  yield this.event(t, "tool.call.completed", { tool_call_id: call.id, name: call.name,
                    arguments: call.arguments, arguments_complete: true });
                  t.state = "AWAITING_TOOL_RESULTS"; pending = [call.id];
                }
                await bounded(this.admitted(t));
                t.dispatchState = "SAFE_POINT";
              } else { t.final = true; t.state = "COMPLETED"; t.dispatchState = "TERMINAL"; }
              stepDone = true;
              yield this.event(t, "turn.completed", { terminal_reason: reason, pending_tool_call_ids: pending,
                pending_interaction_id: interactionId, final_usage_receipt_id: receipt.receipt_id,
                notices: receipt.availability === "NOT_REPORTED" ? ["USAGE_NOT_REPORTED"] : [] });
              return;
            }
          }
        }
      } finally {
        // Abort first: an iterator suspended in reader.read must unblock before return().
        t.controller.abort();
        await frames.return?.(undefined);
      }
      throw new Denied(failure("PROVIDER_UNAVAILABLE", true)); // EOF is not terminal success.
    } catch (error) {
      if (!t.final) {
        t.final = true; t.dispatchState = "TERMINAL";
        if (t.cancel) {
          t.state = "CANCELLED";
          yield this.event(t, "turn.cancelled", { requested_by: t.cancel, provider_stop: "BEST_EFFORT",
            quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: t.lastUsage?.receipt_id ?? null });
        } else {
          t.state = "FAILED";
          const safe = error instanceof Denied ? error.error
            : failure(timedOut ? "TIMEOUT" : error instanceof WireError ? error.code : "PROVIDER_UNAVAILABLE", t.dispatched);
          yield this.event(t, "turn.failed", { error: this.safeFailure(t, safe) });
        }
      }
    } finally {
      clearTimeout(timer); options.signal?.removeEventListener("abort", abort); t.controller.abort();
      // Early consumer return must not permit a second dispatch under the same request key.
      t.streaming = false;
      if (!stepDone && !t.final) { t.final = true; t.state = "UNKNOWN"; t.dispatchState = "UNKNOWN"; this.persist(); }
    }
  }

  async submitToolResults(handle: TurnHandle, input: readonly ToolResult[]): Promise<SubmitAck> {
    const t = this.turn(handle);
    if (!t?.readSession) return failure("CAPABILITY_UNSUPPORTED");
    if (t.submitting || t.streaming || t.resuming || t.replayAfter !== null || t.cancel || t.final) return this.safeFailure(t, failure("CAPABILITY_UNSUPPORTED", t.dispatched));
    t.submitting = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([ (async (): Promise<SubmitAck> => {
        if (!Array.isArray(input) || input.length !== 1 || Buffer.byteLength(JSON.stringify(input)) > 65536) throw new WireError("MALFORMED_TOOL_CALL");
        const results = input.map(v => BridgeToolResultSchema.parse(v)) as ToolResult[];
        await this.admitted(t);
        if (t.readSession!.duplicate(results)) return { accepted: true, duplicate: true };
        if (t.state !== "AWAITING_TOOL_RESULTS") throw new WireError("MALFORMED_TOOL_CALL");
        const pulled = await pullContent(this.options.content, { actor_context_ref: t.request.actor_context_ref,
          turn_id: handle.turnId, attempt_id: handle.attemptId, request_key: handle.requestKey }, controller.signal);
        if (!pulled.ok) throw new Denied(pulled.error);
        const m = AiNativeContextMaterializationSchema.parse(pulled.content);
        const { digest, ...body } = m;
        if (sha256Digest(body) !== digest || m.request_key !== handle.requestKey) throw new WireError("MALFORMED_TOOL_CALL");
        t.readSession!.verify(m, results);
        t.toolResultsCommitted = true;
        await this.admitted(t);
        if (controller.signal.aborted || t.cancel || t.final || t.state !== "AWAITING_TOOL_RESULTS") throw new WireError("AUTH_REVOKED");
        t.readSession!.accept(results); t.step++; t.controller = new AbortController();
        t.lastUsage = null; t.providerRef = null; t.consumed = false; t.state = "STREAMING";
        t.continuation = "TOOL_RESULTS"; t.dispatchState = "READY"; t.replayAfter = null;
        this.persist();
        return { accepted: true, duplicate: false };
      })(), new Promise<SubmitAck>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Denied(failure("TIMEOUT", t.dispatched))); }, this.timeoutMs);
      }) ]);
    } catch (error) {
      return this.safeFailure(t, error instanceof Denied ? error.error
        : failure(error instanceof WireError ? error.code : "MALFORMED_TOOL_CALL", t.dispatched));
    } finally { clearTimeout(timer); controller.abort(); t.submitting = false; }
  }
  async submitInteractionResult(handle: TurnHandle, input: InteractionResult): Promise<SubmitAck> {
    const t = this.turn(handle);
    if (!t?.readSession || !t.connection?.interactions_enabled) return failure("CAPABILITY_UNSUPPORTED");
    if (t.submitting || t.streaming || t.resuming || t.replayAfter !== null || t.cancel || t.final) return this.safeFailure(t, failure("CAPABILITY_UNSUPPORTED", t.dispatched));
    t.submitting = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([(async (): Promise<SubmitAck> => {
        if (Buffer.byteLength(JSON.stringify(input)) > 32768) throw new WireError("MALFORMED_TOOL_CALL");
        const result = BridgeInteractionResultSchema.parse(input) as InteractionResult;
        await this.admitted(t);
        if (t.readSession!.duplicateInteraction(result)) return { accepted: true, duplicate: true };
        if (t.state !== "AWAITING_INTERACTION") throw new WireError("MALFORMED_TOOL_CALL");
        if (t.suspendedUntil === null || this.now() >= t.suspendedUntil) throw new Denied(failure("TIMEOUT", t.dispatched));
        t.readSession!.verifyInteraction(result, t.request.actor_context_ref);
        // The gateway's private push occurs only after the answer transaction commits.
        // Pull rechecks current conversation egress; it does not expose domain interaction rows.
        const pulled = await pullContent(this.options.content, { actor_context_ref: t.request.actor_context_ref,
          turn_id: handle.turnId, attempt_id: handle.attemptId, request_key: handle.requestKey }, controller.signal);
        if (!pulled.ok) throw new Denied(pulled.error);
        const materialized = AiNativeContextMaterializationSchema.parse(pulled.content);
        const { digest, ...body } = materialized;
        if (materialized.request_key !== handle.requestKey || sha256Digest(body) !== digest) throw new WireError("MALFORMED_TOOL_CALL");
        t.readSession!.verify(materialized);
        await this.admitted(t);
        if (controller.signal.aborted || t.cancel || t.final || t.state !== "AWAITING_INTERACTION") throw new WireError("AUTH_REVOKED");
        t.readSession!.acceptInteraction(result, t.request.actor_context_ref);
        t.step++; t.controller = new AbortController(); t.lastUsage = null; t.providerRef = null;
        t.consumed = false; t.state = "STREAMING"; t.continuation = "INTERACTION_RESULT";
        t.dispatchState = "READY"; t.replayAfter = null; t.suspendedUntil = null; this.persist();
        return { accepted: true, duplicate: false };
      })(), new Promise<SubmitAck>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Denied(failure("TIMEOUT", t.dispatched))); }, this.timeoutMs);
      })]);
    } catch (error) {
      return this.safeFailure(t, error instanceof Denied ? error.error
        : failure(error instanceof WireError ? error.code : "MALFORMED_TOOL_CALL", t.dispatched));
    } finally { clearTimeout(timer); controller.abort(); t.submitting = false; }
  }
  async cancelModelTurn(handle: TurnHandle, reason: CancelReason) {
    const t = this.turn(handle);
    if (!t) return failure("PROVIDER_UNAVAILABLE");
    if (!t.final) {
      t.cancel ??= reason; t.controller.abort();
      if (!t.streaming) {
        t.state = "CANCELLED"; t.final = true; t.dispatchState = "TERMINAL";
        this.event(t, "turn.cancelled", { requested_by: t.cancel, provider_stop: "BEST_EFFORT",
          quantbt_effect: "NONE_MODEL_TURN_ONLY", partial_usage_receipt_id: t.lastUsage?.receipt_id ?? null });
      }
    }
    return { requested_by: reason, provider_stop: "BEST_EFFORT" as const,
      quantbt_effect: "NONE_MODEL_TURN_ONLY" as const, partial_usage_receipt_id: t.lastUsage?.receipt_id ?? null };
  }
  async getTurnStatus(handle: TurnHandle): Promise<TurnStatus> {
    const t = this.turn(handle);
    if (t) {
      try {
        const c = await this.authorized(t);
        return { state: t.state, last_sequence: t.sequence, resumable: !!this.options.journal && c.provider === "anthropic" && !t.streaming,
          capability_revision: capabilityRevision(c, !!this.options.journal) };
      } catch { /* No cross-owner/private state leaks through status. */ }
    }
    return { state: "UNKNOWN", last_sequence: 0, resumable: false, capability_revision: "unknown" };
  }
  async resumeTurn(input: ResumeTurnRequest): Promise<TurnHandle> {
    const parsed = BridgeRequestSchema.safeParse(input);
    if (!this.options.journal || !parsed.success || !input.resume) throw new BridgeUnavailableError("Durable provider replay is not configured.");
    const { resume, ...request } = parsed.data;
    const t = this.turn({ turnId: request.turn_id, attemptId: request.attempt_id, requestKey: request.request_key });
    if (!t || t.streaming || t.submitting || t.resuming || sha256Digest(request) !== t.fingerprint
      || resume!.after_sequence > t.sequence) throw new BridgeUnavailableError("The stored provider request requires reconciliation.");
    t.resuming = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    try {
      return await Promise.race([(async () => {
        const c = await this.authorized(t);
        if (c.provider !== "anthropic") throw new BridgeUnavailableError();
        const pulled = await pullContent(this.options.content, { actor_context_ref: request.actor_context_ref,
          turn_id: request.turn_id, attempt_id: request.attempt_id, request_key: request.request_key }, controller.signal);
        if (!pulled.ok) throw new Denied(pulled.error);
        const m = AiNativeContextMaterializationSchema.parse(pulled.content), { digest, ...body } = m;
        if (sha256Digest(body) !== digest || m.request_key !== request.request_key) throw new BridgeUnavailableError();
        if (t.readSession) t.readSession.verify(m);
        else if (t.contextDigest !== null && t.contextDigest !== digest) throw new BridgeUnavailableError();
        await this.authorized(t);
        if (controller.signal.aborted || t.streaming || t.submitting) throw new BridgeUnavailableError();
        t.replayAfter = resume!.after_sequence;
        return { ...t.handle };
      })(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new BridgeUnavailableError("Provider resume timed out; reconcile receipts.")); }, this.timeoutMs);
      })]);
    } finally { clearTimeout(timer); controller.abort(); t.resuming = false; }
  }
}
