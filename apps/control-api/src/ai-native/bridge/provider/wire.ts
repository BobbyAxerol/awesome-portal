import type { AiNativeContextMaterialization } from "../../provider/materializer.contract";
import type { ProviderConnection, ProviderFamily } from "./connections";

export const ENDPOINTS: Readonly<Record<ProviderFamily, string>> = Object.freeze({
  openai: "https://api.openai.com/v1/responses",
  anthropic: "https://api.anthropic.com/v1/messages",
  deepseek: "https://api.deepseek.com/chat/completions",
});
export type Json = Record<string, any>;
export function object(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid provider object.");
  return value as Json;
}
export function count(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error("Invalid provider count.");
  return value as number;
}
export function nativeRequest(c: ProviderConnection, content: AiNativeContextMaterialization): Json {
  // Only the instruction policy receives system priority. References and tool text remain user data.
  const system = content.blocks.filter(b => b.kind === "TRUSTED_POLICY").map(b => b.content).join("\n");
  const references = content.blocks.filter(b => b.kind !== "TRUSTED_POLICY")
    .map(b => JSON.stringify({ kind: b.kind, trust: "REFERENCE_DATA", content: b.content })).join("\n");
  // P1 has no native tool protocol. Historical tool messages are labelled data, never executable messages.
  const messages = content.messages.map(m => ({ role: m.role === "AGENT" ? "assistant" : "user",
    content: m.role.startsWith("TOOL_") ? JSON.stringify({ trust: "UNTRUSTED_TOOL_OUTPUT", content: m.content }) : m.content }));
  const input = [...(references ? [{ role: "user", content: references }] : []), ...messages];
  if (!input.length) throw new WireError("CAPABILITY_UNSUPPORTED");
  if (c.provider === "openai") return { model: c.model, instructions: system, input,
    stream: true, store: false, max_output_tokens: c.dispatch_grant!.max_output_tokens };
  if (c.provider === "anthropic") return { model: c.model, system, messages: input, stream: true,
    max_tokens: c.dispatch_grant!.max_output_tokens,
    ...(c.anthropic_thinking === undefined ? {} : { thinking: { type: c.anthropic_thinking } }) };
  return { model: c.model, messages: [{ role: "system", content: system }, ...input], stream: true,
    thinking: { type: "disabled" }, stream_options: { include_usage: true }, max_tokens: c.dispatch_grant!.max_output_tokens };
}

export function usageQuantities(provider: ProviderFamily, usage: Json) {
  const output = count(usage[provider === "openai" ? "output_tokens" : provider === "anthropic" ? "output_tokens" : "completion_tokens"]);
  let total: number | null, ordinary: number | null, read: number | null, write: number | null;
  if (provider === "anthropic") {
    ordinary = count(usage.input_tokens); read = count(usage.cache_read_input_tokens); write = count(usage.cache_creation_input_tokens);
    total = ordinary !== null && read !== null && write !== null ? ordinary + read + write : null;
    if (total !== null && !Number.isSafeInteger(total)) throw new Error("Provider total exceeds its numeric bound.");
  } else if (provider === "openai") {
    total = count(usage.input_tokens); read = count(usage.input_tokens_details?.cached_tokens); write = null;
    if (total !== null && read !== null && read > total) throw new Error("Inconsistent cache count.");
    ordinary = total !== null && read !== null ? total - read : null;
  } else {
    total = count(usage.prompt_tokens); read = count(usage.prompt_cache_hit_tokens);
    ordinary = count(usage.prompt_cache_miss_tokens); write = null;
    if (total !== null && ordinary !== null && read !== null && ordinary + read !== total) throw new Error("Inconsistent prompt count.");
  }
  const reasoning = provider === "openai" ? count(usage.output_tokens_details?.reasoning_tokens)
    : provider === "anthropic" ? count(usage.output_tokens_details?.thinking_tokens)
    : count(usage.completion_tokens_details?.reasoning_tokens);
  if (reasoning !== null && output !== null && reasoning > output) throw new Error("Inconsistent output count.");
  return { ordinary_input_tokens: ordinary, cache_read_input_tokens: read, cache_write_input_tokens: write,
    cache_write_buckets: [], input_total_tokens: total, output_tokens: output, reasoning_tokens_in_output: reasoning };
}

export type WireEvent = { kind: "started"; id: string } | { kind: "text"; text: string; index: number }
  | { kind: "usage"; usage: Json }
  | { kind: "terminal"; reason: "END_TURN" | "MAX_OUTPUT_TOKENS"; usage: Json };
export class WireError extends Error {
  constructor(readonly code: "AUTH_REVOKED" | "QUOTA_EXCEEDED" | "CAPABILITY_UNSUPPORTED" | "PROVIDER_UNAVAILABLE" | "MALFORMED_TOOL_CALL" | "CONTEXT_TOO_LARGE") {
    super("The provider could not complete this turn.");
  }
}
export class WireDecoder {
  private id: string | null = null;
  private usage: Json = {};
  private stop: "END_TURN" | "MAX_OUTPUT_TOKENS" | null = null;
  private readonly blocks = new Map<number, string>();
  private readonly seenBlocks = new Set<number>();
  terminal = false;
  constructor(readonly provider: ProviderFamily, private readonly model?: string) {}
  decode(event: string, data: string): WireEvent[] {
    if (this.terminal) throw new Error("Provider data after terminal.");
    if (data === "[DONE]") {
      if (this.provider !== "deepseek" || !this.stop || !this.id) throw new Error("Premature provider terminal.");
      this.terminal = true; return [{ kind: "terminal", reason: this.stop, usage: this.usage }];
    }
    const d = object(JSON.parse(data));
    const servedModel = this.provider === "openai" ? d.response?.model : this.provider === "anthropic" ? d.message?.model : d.model;
    if (servedModel !== undefined && this.model !== undefined && servedModel !== this.model) throw new WireError("CAPABILITY_UNSUPPORTED");
    if (event && typeof d.type === "string" && event !== d.type) throw new Error("Mismatched provider event.");
    if (d.type === "error" || d.error) {
      const type = d.error?.type ?? d.error?.code;
      throw new WireError(type === "authentication_error" ? "AUTH_REVOKED" : type === "rate_limit_error" ? "QUOTA_EXCEEDED" : "PROVIDER_UNAVAILABLE");
    }
    const out: WireEvent[] = [];
    const begin = (id: unknown) => {
      if (typeof id !== "string" || !id || id.length > 200) throw new Error("Invalid provider identity.");
      if (this.id && id !== this.id) throw new Error("Provider identity changed.");
      if (!this.id) { this.id = id; out.push({ kind: "started", id }); }
    };
    const text = (value: unknown, index: unknown = 0) => {
      if (!this.id || typeof value !== "string" || value.length > 65536 || !Number.isSafeInteger(index) || (index as number) < 0 || (index as number) > 32) throw new Error("Invalid provider text.");
      if (value) out.push({ kind: "text", text: value, index: index as number });
    };
    const finish = (reason: unknown) => {
      if (typeof reason !== "string") throw new Error("Invalid provider finish reason.");
      if (["stop", "end_turn", "stop_sequence"].includes(reason)) this.stop = "END_TURN";
      else if (["length", "max_tokens", "max_output_tokens"].includes(reason)) this.stop = "MAX_OUTPUT_TOKENS";
      else throw new WireError("CAPABILITY_UNSUPPORTED");
    };
    if (this.provider === "openai") {
      if (d.type === "response.created") begin(d.response?.id);
      else if (d.type === "response.output_text.delta") text(d.delta, d.content_index);
      else if (d.type === "response.completed" || d.type === "response.incomplete") {
        const response = object(d.response); begin(response.id);
        if (response.output?.some((v: Json) => v.type !== "message" && v.type !== "reasoning")) throw new WireError("CAPABILITY_UNSUPPORTED");
        if (d.type === "response.completed" && response.status === "completed") this.stop = "END_TURN";
        else if (d.type === "response.incomplete" && response.status === "incomplete") {
          if (response.incomplete_details?.reason !== "max_output_tokens") throw new WireError("CAPABILITY_UNSUPPORTED");
          this.stop = "MAX_OUTPUT_TOKENS";
        } else throw new WireError("PROVIDER_UNAVAILABLE");
        this.usage = response.usage == null ? {} : object(response.usage); this.terminal = true;
        out.push({ kind: "terminal", reason: this.stop!, usage: this.usage });
      } else if (d.type === "response.failed") throw new WireError("PROVIDER_UNAVAILABLE");
      else if (d.type === "response.output_item.added" && d.item?.type === "function_call") throw new WireError("CAPABILITY_UNSUPPORTED");
    } else if (this.provider === "anthropic") {
      if (d.type === "message_start") {
        if (this.id) throw new Error("Duplicate provider start.");
        begin(d.message?.id); this.usage = object(d.message?.usage ?? {});
        if (Object.keys(this.usage).length) out.push({ kind: "usage", usage: this.usage });
      }
      else if (d.type === "content_block_start") {
        if (!this.id || this.stop || !Number.isInteger(d.index) || d.index < 0 || d.index > 32 || this.seenBlocks.has(d.index)) throw new Error("Invalid provider block start.");
        if (!["text", "thinking", "redacted_thinking"].includes(d.content_block?.type)) throw new WireError("CAPABILITY_UNSUPPORTED");
        this.blocks.set(d.index, d.content_block.type); this.seenBlocks.add(d.index);
        if (d.content_block?.type === "text") text(d.content_block.text, d.index);
      } else if (d.type === "content_block_delta") {
        if (this.stop || !this.blocks.has(d.index)) throw new Error("Provider delta outside an open block.");
        if (d.delta?.type === "text_delta") {
          if (this.blocks.get(d.index) !== "text") throw new Error("Provider block changed type.");
          text(d.delta.text, d.index);
        }
      } else if (d.type === "content_block_stop") {
        if (!this.blocks.delete(d.index)) throw new Error("Provider stopped an unknown block.");
      } else if (d.type === "message_delta") {
        if (!this.id || this.blocks.size) throw new Error("Provider message delta before block close.");
        if (d.delta?.stop_reason) finish(d.delta.stop_reason);
        if (d.usage != null) {
          const next = object(d.usage);
          for (const field of ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"]) {
            if (count(next[field]) !== null && count(this.usage[field]) !== null && next[field] < this.usage[field]) throw new Error("Provider usage regressed.");
          }
          this.usage = { ...this.usage, ...next }; out.push({ kind: "usage", usage: this.usage });
        }
      }
      else if (d.type === "message_stop") {
        if (!this.id || !this.stop || this.blocks.size) throw new Error("Premature provider terminal.");
        this.terminal = true; out.push({ kind: "terminal", reason: this.stop, usage: this.usage });
      }
    } else {
      begin(d.id);
      if (!Array.isArray(d.choices) || d.choices.length > 1) throw new Error("Invalid provider choices.");
      const choice = d.choices[0];
      if (choice?.delta?.tool_calls?.length) throw new WireError("CAPABILITY_UNSUPPORTED");
      if (choice?.delta?.content != null) {
        if (this.stop && choice.delta.content !== "") throw new Error("Provider text after finish.");
        text(choice.delta.content);
      }
      if (choice?.finish_reason != null) finish(choice.finish_reason);
      if (d.usage != null) { this.usage = object(d.usage); out.push({ kind: "usage", usage: this.usage }); }
    }
    return out;
  }
}
