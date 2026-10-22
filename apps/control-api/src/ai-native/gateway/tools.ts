/**
 * In-process executors of the ANX-01 tool catalog (one READ tool).
 *
 * An executor receives arguments the gateway already validated and a context
 * the gateway already authorized; it never reads another session, never
 * writes, never calls QuantBT or a provider, and returns bounded output that
 * the bridge must treat as untrusted data.
 */

import { Injectable } from "@nestjs/common";

import type { AiNativeContextComponentKey, AiNativeContextManifest, AiNativeContextRef } from "../session.contract";
import { AI_NATIVE_CONTEXT_COMPONENT_KEYS } from "../session.contract";
import type { ReadSessionContextArguments } from "./policy";

export const MAXIMUM_INLINE_TOOL_OUTPUT_CHARS = 8_192;

export interface ToolExecutionContext {
  contextRevision: number;
  manifest: AiNativeContextManifest;
  pinnedRefs: readonly AiNativeContextRef[];
}

export interface ToolExecutionOutput {
  content: string;
  truncated: boolean;
  summary: string;
}

@Injectable()
export class AiNativeToolExecutor {
  async execute(name: string, args: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionOutput> {
    if (name !== "research.read_session_context") throw new Error(`no executor for ${name}`);
    const requested = (args as ReadSessionContextArguments).components ?? [...AI_NATIVE_CONTEXT_COMPONENT_KEYS];
    const components: Partial<Record<AiNativeContextComponentKey, { state: string; ref: string | null; summary: string | null }>> = {};
    for (const key of requested) {
      const component = context.manifest[key];
      components[key] = { state: component.state, ref: component.ref, summary: component.summary };
    }
    const full = JSON.stringify({ context_revision: context.contextRevision, components, pinned_refs: context.pinnedRefs });
    const truncated = full.length > MAXIMUM_INLINE_TOOL_OUTPUT_CHARS;
    const bound = requested.filter((key) => context.manifest[key].state === "BOUND").length;
    return {
      content: truncated ? full.slice(0, MAXIMUM_INLINE_TOOL_OUTPUT_CHARS) : full,
      truncated,
      summary: `Read session context r${context.contextRevision}: ${bound} of ${requested.length} components bound`,
    };
  }
}
