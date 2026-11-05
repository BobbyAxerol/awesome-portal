import { createHash } from "node:crypto";

import type { InteractionResult, ToolResult, TurnHandle, UserInteractionV1 } from "../contract";
import { canonicalJson, sha256Digest } from "../../context/canonical";
import { AI_NATIVE_TOOL_CATALOG } from "../../gateway/policy";
import type { AiNativeContextMaterialization } from "../../provider/materializer.contract";
import type { ProviderConnection } from "./connections";
import { count, nativeRequest, object, WireError, type Json, type WireEvent } from "./wire";
import { ASK_USER_TOOL, askUserTool, interactionCard, interactionResultContent, interactionResultDigest, verifyInteractionResult } from "./interactions";

const opaque = (prefix: string, value: string) => `${prefix}:${createHash("sha256").update(value).digest("hex")}`;
/** Dotted catalog names are not portable native names. Only this attempt's admitted subset resolves an alias. */
export const nativeToolName = (name: string) => `read_${createHash("sha256").update(name).digest("hex").slice(0, 48)}`;
const malformed = (): never => { throw new WireError("MALFORMED_TOOL_CALL"); };
const baseOf = (m: AiNativeContextMaterialization) => {
  const { digest: _digest, ...body } = m;
  return { ...body, messages: m.messages.filter(v => !v.role.startsWith("TOOL_")) };
};

export function resultContent(result: ToolResult): string {
  return canonicalJson(result.outcome === "SUCCEEDED"
    ? { outcome: result.outcome, output: result.output }
    : { outcome: result.outcome, failure: result.failure });
}
export interface ReadCall { kind: "read"; id: string; nativeId: string; name: string; arguments: Record<string, unknown> }
interface RecordedCall extends ReadCall { result: ToolResult | null }
interface RecordedInteraction { kind: "interaction"; id: string; nativeId: string; card: UserInteractionV1; result: InteractionResult | null }
export interface AnthropicSessionState {
  baseDigest: string; aliases: [string, string][]; calls: RecordedCall[]; history: Json[];
  accepted: string[]; pendingId: string | null; interactions: RecordedInteraction[]; pendingInteractionId: string | null;
}
export type ReadWireEvent = WireEvent | { kind: "read-terminal";
  reason: "END_TURN" | "MAX_OUTPUT_TOKENS" | "AWAITING_TOOL_RESULTS"; usage: Json; blocks: Json[] };

/** Native history is private. Only the provider's encrypted journal may persist its snapshot. */
export class AnthropicReadSession {
  private readonly baseDigest: string;
  private readonly aliases = new Map<string, string>();
  private readonly calls: RecordedCall[] = [];
  private readonly history: Json[] = [];
  private readonly accepted = new Set<string>();
  private pending: RecordedCall | null = null;
  private readonly interactions: RecordedInteraction[] = [];
  private pendingInteraction: RecordedInteraction | null = null;
  constructor(private readonly handle: TurnHandle, initial: AiNativeContextMaterialization | null,
    options: { reads: boolean; interactions: boolean; proposals?: boolean; experiments?: boolean; reviews?: boolean } = { reads: true, interactions: false }, saved?: AnthropicSessionState) {
    if (saved) {
      this.baseDigest = saved.baseDigest;
      for (const pair of saved.aliases) this.aliases.set(...pair);
      this.calls.push(...structuredClone(saved.calls)); this.history.push(...structuredClone(saved.history));
      this.interactions.push(...structuredClone(saved.interactions));
      for (const digest of saved.accepted) this.accepted.add(digest);
      this.pending = this.calls.find(v => v.id === saved.pendingId) ?? null;
      this.pendingInteraction = this.interactions.find(v => v.id === saved.pendingInteractionId) ?? null;
      return;
    }
    if (!initial) throw new WireError("CAPABILITY_UNSUPPORTED");
    if (initial.messages.some(v => v.role.startsWith("TOOL_"))) throw new WireError("CAPABILITY_UNSUPPORTED");
    this.baseDigest = sha256Digest(baseOf(initial));
    const names = new Set<string>();
    for (const tool of initial.tools) {
      if (names.has(tool.name)) malformed();
      names.add(tool.name);
      if (options.reads && tool.effect_class === "READ_AUTHORIZED") this.aliases.set(nativeToolName(tool.name), tool.name);
      // Proposal is a bounded gateway operation. Apply, Reject, Check candidate,
      // registration and dispatch remain user actions, never native aliases.
      if (options.proposals && tool.name === "draft.propose_change" && tool.effect_class === "PROPOSE_CHANGE") {
        this.aliases.set(nativeToolName(tool.name), tool.name);
      }
      // DRAFT preparation is not approval. Review submissions remain proposals;
      // the gateway validates task scope, evidence and every persisted finding.
      if ((options.experiments && tool.name === "experiments.prepare" && tool.effect_class === "PREPARE_EXPERIMENT")
        || (options.reviews && tool.name === "reviews.submit" && tool.effect_class === "PROPOSE_CHANGE")) {
        this.aliases.set(nativeToolName(tool.name), tool.name);
      }
    }
    if (options.interactions) this.aliases.set(ASK_USER_TOOL, ASK_USER_TOOL);
  }
  snapshot(): AnthropicSessionState {
    return structuredClone({ baseDigest: this.baseDigest, aliases: [...this.aliases], calls: this.calls, history: this.history,
      accepted: [...this.accepted], pendingId: this.pending?.id ?? null, interactions: this.interactions,
      pendingInteractionId: this.pendingInteraction?.id ?? null });
  }
  decoder(model: string): AnthropicReadDecoder { return new AnthropicReadDecoder(model, this.aliases); }
  request(c: ProviderConnection, m: AiNativeContextMaterialization): Json {
    this.verify(m);
    const body = nativeRequest(c, { ...m, messages: m.messages.filter(v => !v.role.startsWith("TOOL_")) });
    const tools = m.tools.filter(v => this.aliases.has(nativeToolName(v.name))).map(v => ({
      name: nativeToolName(v.name), description: `${v.name}: ${v.description}`, input_schema: v.arguments_json_schema,
    }));
    if (this.aliases.has(ASK_USER_TOOL)) tools.push(askUserTool);
    return { ...body, messages: [...body.messages, ...this.history], ...(tools.length ? {
      tools, tool_choice: { type: "auto", disable_parallel_tool_use: true },
    } : {}) };
  }
  complete(blocks: Json[], step: number, taskId: string): ReadCall | RecordedInteraction {
    if (this.pending || this.pendingInteraction || step >= 8 || this.calls.length + this.interactions.length >= 8) malformed();
    const tools = blocks.filter(b => b.type === "tool_use");
    if (tools.length !== 1) malformed();
    const tool = tools[0], name = this.aliases.get(tool.name);
    if (!name || [...this.calls, ...this.interactions].some(c => c.nativeId === tool.id)) malformed();
    if (name === ASK_USER_TOOL) {
      const id = opaque("interaction", `${this.handle.requestKey}:${step}:${tool.id}`);
      const call: RecordedInteraction = { kind: "interaction", id, nativeId: tool.id, card: interactionCard(object(tool.input), id, taskId), result: null };
      this.history.push({ role: "assistant", content: structuredClone(blocks) });
      this.interactions.push(call); this.pendingInteraction = call;
      return call;
    }
    const call: RecordedCall = { kind: "read", id: opaque("tool", `${this.handle.requestKey}:${step}:${tool.id}`),
      nativeId: tool.id, name: name!, arguments: structuredClone(tool.input), result: null };
    this.history.push({ role: "assistant", content: structuredClone(blocks) });
    this.calls.push(call); this.pending = call;
    return call;
  }
  duplicate(results: readonly ToolResult[]): boolean { return this.accepted.has(sha256Digest(results)); }
  duplicateInteraction(result: InteractionResult): boolean { return this.accepted.has(interactionResultDigest(result)); }
  verifyInteraction(result: InteractionResult, actorRef: string): void {
    if (!this.pendingInteraction) malformed();
    verifyInteractionResult(this.pendingInteraction!.card, this.handle, actorRef, result);
  }
  acceptInteraction(result: InteractionResult, actorRef: string): void {
    this.verifyInteraction(result, actorRef);
    const call = this.pendingInteraction!;
    call.result = structuredClone(result);
    this.history.push({ role: "user", content: [{ type: "tool_result", tool_use_id: call.nativeId,
      content: interactionResultContent(result), is_error: false }] });
    this.accepted.add(interactionResultDigest(result)); this.pendingInteraction = null;
  }
  /** Pure check first; no receipt/history is mutated until every binding matches fresh materialization. */
  verify(m: AiNativeContextMaterialization, incoming?: readonly ToolResult[]): void {
    if (sha256Digest(baseOf(m)) !== this.baseDigest) throw new WireError("CAPABILITY_UNSUPPORTED");
    if (incoming && (incoming.length !== 1 || !this.pending || incoming[0].tool_call_id !== this.pending.id)) malformed();
    const messages = m.messages.filter(v => v.role.startsWith("TOOL_"));
    const completed = this.calls.filter(c => c.result || incoming?.[0]?.tool_call_id === c.id);
    if (messages.length !== completed.length * 2) malformed();
    for (const call of completed) {
      const result = call.result ?? incoming![0];
      if (result.turn_id !== this.handle.turnId || result.attempt_id !== this.handle.attemptId
        || result.request_key !== `${this.handle.requestKey}:${call.id}`
        || (result.outcome === "SUCCEEDED" && result.operation_receipt_ref === null)) malformed();
      const pair = messages.filter(v => v.tool_call_id === call.id && v.turn_id === this.handle.turnId);
      const request = pair.filter(v => v.role === "TOOL_REQUEST"), response = pair.filter(v => v.role === "TOOL_RESULT");
      if (request.length !== 1 || response.length !== 1) malformed();
      const recorded = canonicalJson(JSON.parse(request[0].content));
      // Reuse the received pure parser to compare the gateway's canonical args
      // (e.g. trimmed search text). This is a binding check, never permission or execution.
      const parsed = AI_NATIVE_TOOL_CATALOG.find(v => v.name === call.name)?.arguments.safeParse(call.arguments);
      const expected = canonicalJson({ name: call.name, arguments: parsed?.success ? parsed.data : call.arguments });
      const denied = canonicalJson({ name: null, arguments: null, recorded: false });
      if (recorded !== expected && !(result.outcome !== "SUCCEEDED" && recorded === denied)) malformed();
      const dataClass = recorded === denied ? "PLATFORM_INSTRUCTIONS" : m.tools.find(v => v.name === call.name)?.data_class;
      if (!dataClass || request[0].content_trust !== "MODEL_TEXT" || request[0].data_class !== dataClass
        || response[0].data_class !== dataClass) malformed();
      if (canonicalJson(JSON.parse(response[0].content)) !== resultContent(result)
        || response[0].content_trust !== "UNTRUSTED_TOOL_OUTPUT") malformed();
    }
  }
  accept(results: readonly ToolResult[]): void {
    const call = this.pending;
    if (!call || results.length !== 1 || call.id !== results[0].tool_call_id) malformed();
    const result = structuredClone(results[0]);
    call!.result = result;
    this.history.push({ role: "user", content: [{ type: "tool_result", tool_use_id: call!.nativeId,
      content: resultContent(result), is_error: result.outcome !== "SUCCEEDED" }] });
    this.accepted.add(sha256Digest(results)); this.pending = null;
  }
}

/** Complete JSON and a valid message_stop are required before any call becomes executable by the gateway. */
export class AnthropicReadDecoder {
  private id: string | null = null;
  private usage: Json = {};
  private stop: "END_TURN" | "MAX_OUTPUT_TOKENS" | "AWAITING_TOOL_RESULTS" | null = null;
  private readonly blocks: Json[] = [];
  private open: number | null = null;
  private json = "";
  terminal = false;
  constructor(private readonly model: string, private readonly aliases: ReadonlyMap<string, string>) {}
  decode(event: string, data: string): ReadWireEvent[] {
    if (this.terminal) throw new WireError("PROVIDER_UNAVAILABLE");
    const d = object(JSON.parse(data));
    if (event && d.type !== event) throw new WireError("PROVIDER_UNAVAILABLE");
    if (d.type === "error") throw new WireError(d.error?.type === "authentication_error" ? "AUTH_REVOKED"
      : d.error?.type === "rate_limit_error" ? "QUOTA_EXCEEDED" : "PROVIDER_UNAVAILABLE");
    const out: ReadWireEvent[] = [];
    const text = (value: unknown, index: number) => {
      if (typeof value !== "string" || value.length > 65536) malformed();
      if (value) out.push({ kind: "text", text: value as string, index });
    };
    if (d.type === "ping") return out;
    if (d.type === "message_start") {
      if (this.id || typeof d.message?.id !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(d.message.id)
        || d.message.model !== this.model || (d.message.content?.length ?? 0) !== 0) throw new WireError("CAPABILITY_UNSUPPORTED");
      this.id = d.message.id; this.usage = object(d.message.usage ?? {});
      out.push({ kind: "started", id: this.id! }, { kind: "usage", usage: this.usage });
    } else if (d.type === "content_block_start") {
      if (!this.id || this.stop || this.open !== null || d.index !== this.blocks.length || d.index >= 32) malformed();
      const b = object(d.content_block);
      if (!["text", "thinking", "redacted_thinking", "tool_use"].includes(b.type)) throw new WireError("CAPABILITY_UNSUPPORTED");
      if (b.type === "tool_use") {
        if (!this.aliases.has(b.name) || typeof b.id !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(b.id)
          || this.blocks.some(v => v.type === "tool_use") || Object.keys(object(b.input)).length) malformed();
        this.json = "";
      } else if (b.type === "text") text(b.text, d.index);
      else if (b.type === "thinking" && (typeof b.thinking !== "string" || typeof b.signature !== "string")) malformed();
      else if (b.type === "redacted_thinking" && typeof b.data !== "string") malformed();
      this.blocks.push(structuredClone(b)); this.open = d.index;
    } else if (d.type === "content_block_delta") {
      if (this.open === null || this.open !== d.index || this.stop) malformed();
      const b = this.blocks[this.open!], delta = object(d.delta);
      if (b.type === "tool_use" && delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
        this.json += delta.partial_json;
        if (Buffer.byteLength(this.json) > 32768) malformed();
      } else if (b.type === "text" && delta.type === "text_delta") { text(delta.text, d.index); b.text += delta.text; }
      else if (b.type === "thinking" && delta.type === "thinking_delta" && typeof delta.thinking === "string") b.thinking += delta.thinking;
      else if (b.type === "thinking" && delta.type === "signature_delta" && typeof delta.signature === "string") b.signature += delta.signature;
      else malformed();
      if (Buffer.byteLength(JSON.stringify(b)) > 262144) throw new WireError("CONTEXT_TOO_LARGE");
    } else if (d.type === "content_block_stop") {
      if (this.open === null || this.open !== d.index) malformed();
      const b = this.blocks[this.open!];
      // max_tokens may close a tool block mid-JSON. Keep the byte bound, but
      // defer tool JSON validation until the final stop reason is known.
      if (b.type === "thinking" && !b.signature) malformed();
      this.open = null;
    } else if (d.type === "message_delta") {
      if (!this.id) malformed();
      if (this.open !== null) {
        // Fine-grained tool input may end at max_tokens without block_stop.
        // This is truncation only: never turn that open input into a call.
        if (d.delta?.stop_reason !== "max_tokens" || this.blocks[this.open!].type !== "tool_use") malformed();
        this.open = null;
      }
      const reason = d.delta?.stop_reason;
      if (reason) {
        if (this.stop) malformed();
        this.stop = reason === "end_turn" || reason === "stop_sequence" ? "END_TURN"
          : reason === "max_tokens" ? "MAX_OUTPUT_TOKENS" : reason === "tool_use" ? "AWAITING_TOOL_RESULTS" : null;
        if (!this.stop) throw new WireError("CAPABILITY_UNSUPPORTED");
      }
      if (d.usage != null) {
        const next = object(d.usage);
        for (const field of ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"]) {
          if (count(next[field]) !== null && count(this.usage[field]) !== null && next[field] < this.usage[field]) throw new WireError("PROVIDER_UNAVAILABLE");
        }
        this.usage = { ...this.usage, ...next }; out.push({ kind: "usage", usage: this.usage });
      }
    } else if (d.type === "message_stop") {
      if (!this.id || !this.stop || this.open !== null) malformed();
      const calls = this.blocks.filter(v => v.type === "tool_use");
      if (this.stop === "AWAITING_TOOL_RESULTS") {
        if (calls.length !== 1) malformed();
        try { calls[0].input = this.json ? object(JSON.parse(this.json)) : {}; } catch { malformed(); }
      } else if (this.stop !== "MAX_OUTPUT_TOKENS" && calls.length !== 0) malformed();
      this.terminal = true;
      out.push({ kind: "read-terminal", reason: this.stop!, usage: this.usage,
        blocks: this.stop === "MAX_OUTPUT_TOKENS" ? [] : structuredClone(this.blocks) });
    } else throw new WireError("CAPABILITY_UNSUPPORTED");
    return out;
  }
}
