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
import { BridgeRequestSchema, BridgeToolResultSchema } from "../../provider/bridge.schemas";
import { AiNativeContextMaterializationSchema } from "../../provider/materializer.contract";
import { ProviderConnections, type ProviderConnection } from "./connections";
import { maximumRequestSpend, usdUnits } from "./budget";
import { readSse } from "./sse";
import { ENDPOINTS, nativeRequest, usageQuantities, WireDecoder, WireError, type Json } from "./wire";
import { AnthropicReadSession } from "./anthropic-tools";

export const PROVIDER_BRIDGE_VERSION = "anpi-p2.1";
export const PROVIDER_CONTRACT_VERSION = "1.1.0";
const MAPPING_VERSION = "anpi-p1.usage.1";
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
  step: number; streaming: boolean; submitting: boolean; usageRevision: number;
  readSession: AnthropicReadSession | null; toolResultsCommitted: boolean;
}
export interface ProviderAdapterOptions {
  connections: ProviderConnections;
  content: AiNativeContentPullPort;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

const capabilityRevision = (c: ProviderConnection) => opaque("capability", `${PROVIDER_BRIDGE_VERSION}:${c.policy_revision}:${!!c.read_tools_enabled}`);

/** Bounded native exchanges; Anthropic read continuation is explicit opt-in. No automatic retry or durable resume. */
export class NativeProviderBridge implements AgentBridgePort {
  private readonly turns = new Map<string, Turn>();
  private readonly reservations = new Map<string, { requests: number; usd: bigint }>();
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  constructor(private readonly options: ProviderAdapterOptions) {
    this.fetcher = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 120_000) throw new Error("Invalid provider timeout.");
  }

  async getCapabilities(query: CapabilitiesQuery): Promise<Capabilities> {
    const c = await this.options.connections.scoped(query.connectionRef, query.actorContextRef);
    if (!c || c.auth_mode !== "SERVER_HELD_API_KEY") throw new BridgeUnavailableError();
    // Configured connectivity is not an authentication probe or native qualification.
    return {
      schema_version: "ai_native.agent_bridge.capabilities.v1", bridge_version: PROVIDER_BRIDGE_VERSION,
      contract: { contract_version: PROVIDER_CONTRACT_VERSION, supported_schema_versions: Object.values(BRIDGE_SCHEMA_VERSIONS),
        accepts_context_delivery_plan: true, exchange_loop_mode: "STEPWISE_CONTINUATION" },
      policy_revision: c.policy_revision, capability_revision: capabilityRevision(c),
      connections: [{ connection_ref: c.connection_ref, state: c.state, auth_mode: c.auth_mode,
        billing_mode: "METERED_API", connection_owner: c.connection_owner }],
      model_profiles: [{ model_profile_ref: c.model_profile_ref, provider: c.provider, model: c.model,
        transport: c.provider === "openai" ? "responses-sse" : c.provider === "anthropic" ? "messages-sse" : "chat-completions-sse",
        auth_mode: c.auth_mode, billing_mode: "METERED_API", connection_owner: c.connection_owner,
        capability_revision: capabilityRevision(c), runtime_label: "REAL_PROVIDER",
        features: { streaming: true, tool_calling: !!c.read_tools_enabled, parallel_tool_calls: false, images: false, files: false,
          resume: "UNSUPPORTED", cancel: "BEST_EFFORT", max_suspend_seconds: null },
        limits: { max_context_tokens: null, max_output_tokens: c.dispatch_grant?.max_output_tokens ?? null, max_tool_calls_per_step: c.read_tools_enabled ? 1 : 0 },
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
    if (Buffer.byteLength(JSON.stringify(input)) > 262144) throw new BridgeUnavailableError();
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
      streaming: false, submitting: false, usageRevision: 0, readSession: null, toolResultsCommitted: false });
    return { ...handle };
  }

  private turn(handle: TurnHandle): Turn | null {
    const t = this.turns.get(handle.requestKey);
    return t && t.handle.turnId === handle.turnId && t.handle.attemptId === handle.attemptId ? t : null;
  }
  private event<K extends BridgeEventType>(t: Turn, type: K, payload: BridgeEventPayloadMapV1[K]): BridgeEvent {
    const sequence = ++t.sequence;
    return { schema_version: "ai_native.agent_bridge.event.v1", event_id: opaque("event", `${t.handle.requestKey}:${sequence}`),
      turn_id: t.handle.turnId, attempt_id: t.handle.attemptId, sequence, step_index: t.step, type, payload } as BridgeEvent;
  }
  private safeFailure(t: Turn, error: BridgeErrorV1): BridgeErrorV1 {
    return t.toolResultsCommitted ? { ...error, side_effect_state: "TOOL_RESULTS_COMMITTED", consumer_action: "RECONCILE_RECEIPTS_FIRST" } : error;
  }
  private async admitted(t: Turn): Promise<ProviderConnection> {
    const r = t.request;
    const actor = await this.options.connections.actors.resolve(r.actor_context_ref);
    const c = await this.options.connections.scoped(r.connection_ref, r.actor_context_ref);
    if (!actor?.live || actor.actor_context_ref !== r.actor_context_ref || actor.kind !== "ATTEMPT" || actor.attempt_id !== r.attempt_id
      || actor.model_profile_ref !== r.model_profile_ref || !c || c.state !== "CONNECTED") throw new Denied(failure("AUTH_REVOKED", t.dispatched));
    if (c.auth_mode !== "SERVER_HELD_API_KEY" || c.model_profile_ref !== r.model_profile_ref
      || c.policy_revision !== r.policy_revision) throw new Denied(failure("CAPABILITY_UNSUPPORTED", t.dispatched));
    const grant = c.dispatch_grant;
    if (!grant || grant.budget_ref !== r.budget_ref || Date.parse(grant.expires_at) <= this.now()
      || maximumRequestSpend(c, this.now()) === null) throw new Denied(failure("QUOTA_EXCEEDED", t.dispatched));
    if (t.connection && sha256Digest(c) !== sha256Digest(t.connection)) throw new Denied(failure("AUTH_REVOKED", t.dispatched));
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
    if (!t || t.final || t.consumed || t.streaming || t.submitting || (options.afterSequence ?? 0) !== t.sequence) throw new BridgeUnavailableError();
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
      if (c.read_tools_enabled && !t.readSession) t.readSession = new AnthropicReadSession(handle, materialized);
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
              yield this.event(t, "turn.started", { model_profile_ref: c.model_profile_ref, capability_revision: capabilityRevision(c),
                bridge_version: PROVIDER_BRIDGE_VERSION, provider_request_ref: t.providerRef, continuation_of: t.step === 0 ? "NONE" : "TOOL_RESULTS" });
            } else if (part.kind === "text") yield this.event(t, "text.delta", { block_index: part.index, text: part.text });
            else if (part.kind === "usage") yield this.event(t, "usage.updated", { receipt: this.receipt(t, c, part.usage, "CUMULATIVE_SNAPSHOT") });
            else {
              const receipt = this.receipt(t, c, part.usage);
              yield this.event(t, "usage.updated", { receipt });
              // Recheck after the consumer persists usage: Stop/revocation can arrive between yields.
              await bounded(this.admitted(t));
              let pending: string[] = [];
              if (part.kind === "read-terminal" && part.reason === "AWAITING_TOOL_RESULTS") {
                const call = t.readSession!.complete(part.blocks, t.step);
                yield this.event(t, "tool.call.completed", { tool_call_id: call.id, name: call.name,
                  arguments: call.arguments, arguments_complete: true });
                await bounded(this.admitted(t));
                t.state = "AWAITING_TOOL_RESULTS"; pending = [call.id];
              } else { t.final = true; t.state = "COMPLETED"; }
              stepDone = true;
              yield this.event(t, "turn.completed", { terminal_reason: part.reason, pending_tool_call_ids: pending,
                pending_interaction_id: null, final_usage_receipt_id: receipt.receipt_id,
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
        t.final = true;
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
      if (!stepDone && !t.final) { t.final = true; t.state = "UNKNOWN"; }
    }
  }

  async submitToolResults(handle: TurnHandle, input: readonly ToolResult[]): Promise<SubmitAck> {
    const t = this.turn(handle);
    if (!t?.readSession) return failure("CAPABILITY_UNSUPPORTED");
    if (t.submitting || t.streaming || t.cancel || t.final) return this.safeFailure(t, failure("CAPABILITY_UNSUPPORTED", t.dispatched));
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
        return { accepted: true, duplicate: false };
      })(), new Promise<SubmitAck>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Denied(failure("TIMEOUT", t.dispatched))); }, this.timeoutMs);
      }) ]);
    } catch (error) {
      return this.safeFailure(t, error instanceof Denied ? error.error
        : failure(error instanceof WireError ? error.code : "MALFORMED_TOOL_CALL", t.dispatched));
    } finally { clearTimeout(timer); controller.abort(); t.submitting = false; }
  }
  async submitInteractionResult(_h: TurnHandle, _r: InteractionResult): Promise<SubmitAck> { return failure("CAPABILITY_UNSUPPORTED"); }
  async cancelModelTurn(handle: TurnHandle, reason: CancelReason) {
    const t = this.turn(handle);
    if (!t) return failure("PROVIDER_UNAVAILABLE");
    if (!t.final) { t.cancel ??= reason; t.controller.abort(); if (t.state === "AWAITING_TOOL_RESULTS" || !t.streaming) { t.state = "CANCELLED"; t.final = true; } }
    return { requested_by: reason, provider_stop: "BEST_EFFORT" as const,
      quantbt_effect: "NONE_MODEL_TURN_ONLY" as const, partial_usage_receipt_id: t.lastUsage?.receipt_id ?? null };
  }
  async getTurnStatus(handle: TurnHandle): Promise<TurnStatus> {
    const t = this.turn(handle);
    return { state: t?.state ?? "UNKNOWN", last_sequence: t?.sequence ?? 0, resumable: false,
      capability_revision: t?.connection?.policy_revision ?? "unknown" };
  }
  async resumeTurn(_r: ResumeTurnRequest): Promise<TurnHandle> { throw new BridgeUnavailableError("Native durable resume is unsupported in P1."); }
}
