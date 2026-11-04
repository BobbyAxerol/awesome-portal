/**
 * S10-C1 (BR-27, DX-292) · the flag gate of the reads BR-27 added: the
 * `research.read_replay` views WINDOW_ANALYTICS, WINDOW_COMPARE,
 * CHILD_AUDIT_COMPANION, FIXED_OBSERVATIONS and the
 * `research.read_run_progress` tool answer only while
 * `FEATURE_AI_NATIVE_CONTEXT_V1` is on. The module binds
 * `AI_NATIVE_READ_VIEWS_GATE` from the config; an unbound token reads as off.
 * Off, the tool writes a typed absence receipt and calls no reader, so every
 * earlier read stays byte for byte what it was.
 */

import { makeReadReceipt, type ReceiptFields, type ReadResult } from "../context/readers/receipt";
import type { ReaderPage } from "../context/readers/paging";
import type { ToolReaderResolver } from "./tool-registry";
import type { ToolExecutionContext } from "./tools";

export const AI_NATIVE_READ_VIEWS_GATE = Symbol("AI_NATIVE_READ_VIEWS_GATE");

export interface AiNativeReadViewsGate {
  enabled: boolean;
}

/** Bound in `ai-native.module.ts` from `FEATURE_AI_NATIVE_CONTEXT_V1`. */
export function readViewsGateFor(config: { FEATURE_AI_NATIVE_CONTEXT_V1?: string }): AiNativeReadViewsGate {
  return { enabled: config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true" };
}

export function readViewsEnabled(readers: ToolReaderResolver): boolean {
  return readers.get<AiNativeReadViewsGate>(AI_NATIVE_READ_VIEWS_GATE)?.enabled === true;
}

export const READ_VIEW_NOT_ENABLED_CODE = "AI_NATIVE_CONTEXT_V1_NOT_ENABLED";

/** The typed absence of a gated read while the flag is off (source kind of the bound reader, nothing read). */
export function notEnabledRead(readers: ToolReaderResolver, token: symbol, fields: Omit<ReceiptFields, "read_at_utc_ms" | "complete" | "absence">,
  context: ToolExecutionContext): ReadResult<ReaderPage> {
  const kind = (readers.get<{ kind?: unknown }>(token))?.kind;
  return {
    receipt: makeReadReceipt({
      ...fields, source_kind: kind === "FIXTURE" ? "FIXTURE" : "REAL", read_at_utc_ms: context.nowUtcMs, complete: true, row_count: 0,
      absence: { code: READ_VIEW_NOT_ENABLED_CODE, detail: "this read is not enabled in this deployment (FEATURE_AI_NATIVE_CONTEXT_V1 off); nothing was read" },
    }),
    data: { body: {}, next: null },
  };
}
