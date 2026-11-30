/**
 * A3 U-R3 (BR-11, A3 §5.4) · `research.read_alpha_source`: numbered lines of
 * the registered bytes of a pinned ALPHA_VERSION (pin scope ALPHA_VERSION on
 * `alpha_version_id`, egress SOURCE), the `draft.read` shape: from
 * `line_from`, cut by whole lines to `max_chars` (≤ 8 192) with a
 * `line:<n>`-style next line. The head carries provenance: digest, size,
 * origin, retention, entrypoint and lifecycle. A version with no readable
 * bytes is a typed absence on the receipt (no text): NOT_PUBLISHED for the
 * built-in kernel, REFUSED for retention gone / digest mismatch / too large
 * / not UTF-8, NOT_AVAILABLE_IN_FIXTURE on a fixture deployment.
 *
 * Offered to context v1 task subsets only (`TOOL_FLAGS` needs CONTEXT_V1), so
 * the ANX-01 catalogs and every plan compiled before it keep their lists.
 *
 * What it never does: copy the bytes into a draft, propose or apply a change
 * (a change is a child draft, `drafts.create` origin REGISTERED_VERSION, the
 * user's click), read a version that is not pinned, or tell a forbidden
 * version from a missing one.
 */

import { AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../context/ref-access";
import { refKey } from "../context/manifest";
import { AiNativeReadError, makeReadReceipt } from "../context/readers/receipt";
import { AI_NATIVE_REGISTERED_SOURCE_READER, REGISTERED_SOURCE_OPERATION_ID, type AiNativeRegisteredSourceReader, type RegisteredSourceRead } from "../context/readers/alpha-source";
import { splitLines } from "../drafts/drafts.logic";
import { READ_ALPHA_SOURCE_MAX_CHARS, type ReadAlphaSourceArguments } from "./read-alpha-source.args";
import { READ_NOT_READABLE_MESSAGE, READ_UNAVAILABLE_MESSAGE } from "./read-tools-1";
import { writeBoundedRows, type ToolReaderResolver, type ToolRegistryEntry } from "./tool-registry";
// Used inside functions only (the read-tools-N load-order pattern).
import { ToolFailure, type ToolExecutionContext, type ToolExecutionOutput } from "./tools";



function receiptOf(read: RegisteredSourceRead, kind: "REAL" | "FIXTURE", context: ToolExecutionContext, fields: { complete: boolean; truncated: boolean; rows: number }) {
  const absence = read.state === "AVAILABLE" ? null
    : { code: read.reason_code, detail: read.state === "NOT_PUBLISHED" ? "this version has no stored source bytes (the installed built-in kernel or a pre-import registration); its code digest is given"
      : read.state === "REFUSED" ? `the stored source of ${read.alpha_version_id} is not served (${read.reason_code}); no text was read`
      : "no contracts fixture holds registered source bytes" };
  return makeReadReceipt({
    operation_id: REGISTERED_SOURCE_OPERATION_ID,
    group: "alpha_source_version",
    source_kind: kind,
    ref: { ...(read.alpha_id !== null ? { alpha_id: read.alpha_id } : {}), revision: read.alpha_version_id },
    read_at_utc_ms: context.nowUtcMs,
    complete: fields.complete,
    truncated: fields.truncated,
    row_count: fields.rows,
    ...(absence ? { absence } : {}),
  });
}

async function readAlphaSource(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadAlphaSourceArguments;
  const ref = { ref_kind: "ALPHA_VERSION" as const, ref: args.alpha_version_id };
  const denied = await readers.get<AiNativeRefAccess>(AI_NATIVE_REF_ACCESS)?.deniedRefs({ actorUserId: context.actorUserId, workspaceId: context.workspaceId, refs: [ref] });
  if (denied?.has(refKey(ref))) throw new ToolFailure("READ_NOT_READABLE", READ_NOT_READABLE_MESSAGE);
  const reader = readers.get<AiNativeRegisteredSourceReader>(AI_NATIVE_REGISTERED_SOURCE_READER);
  if (!reader) throw new ToolFailure("READ_UNAVAILABLE", READ_UNAVAILABLE_MESSAGE);
  let read: RegisteredSourceRead;
  try {
    read = await reader.read({ actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal,
      alphaId: args.alpha_id, alphaVersionId: args.alpha_version_id });
  } catch (error) {
    if (error instanceof AiNativeReadError && error.reason === "NOT_READABLE") throw new ToolFailure("READ_NOT_READABLE", READ_NOT_READABLE_MESSAGE);
    if (error instanceof AiNativeReadError) throw new ToolFailure("READ_UNAVAILABLE", READ_UNAVAILABLE_MESSAGE);
    throw error;
  }
  const kind = reader.kind === "FIXTURE" ? "FIXTURE" : "REAL";
  if (read.state !== "AVAILABLE") {
    const card = receiptOf(read, kind, context, { complete: true, truncated: false, rows: 0 });
    const { state, ...rest } = read;
    return { content: JSON.stringify({ state, ...rest, note: "No source text was read." }), truncated: false, card,
      summary: `Source of ${read.alpha_version_id} not read: ${read.reason_code}` };
  }
  const { lines } = splitLines(read.source_text);
  const from = args.line_from ?? 1;
  if (lines.length > 0 && from > lines.length) {
    throw new ToolFailure("READ_CONTINUATION_INVALID", `line_from is past the last line (${lines.length}); nothing was read.`);
  }
  const budget = Math.min(args.max_chars ?? READ_ALPHA_SOURCE_MAX_CHARS, READ_ALPHA_SOURCE_MAX_CHARS);
  const numbered = lines.slice(from - 1).map((line, index) => `${from + index}\t${line}`);
  const document = (next: number | null) => ({
    alpha_id: read.alpha_id,
    alpha_version_id: read.alpha_version_id,
    source_digest: read.source_digest,
    byte_length: read.byte_length,
    line_count: lines.length,
    entrypoint: read.entrypoint,
    lifecycle_state: read.lifecycle_state,
    registered_at_utc_ms: read.registered_at_utc_ms,
    origin: read.origin,
    retention: read.retention,
    line_from: from,
    next_line_from: next,
    note: "Registered bytes are immutable; a change is a child draft of this version (drafts.create origin REGISTERED_VERSION), never an edit of these bytes.",
  });
  const probe = writeBoundedRows(document(lines.length + 1), "lines", numbered, budget);
  const cut = probe.rowsInline < numbered.length;
  const next = cut ? from + probe.rowsInline : null;
  const written = writeBoundedRows(document(next), "lines", numbered.slice(0, probe.rowsInline), budget);
  const truncated = cut || written.truncated;
  const card = receiptOf(read, kind, context, { complete: from === 1 && !truncated, truncated, rows: probe.rowsInline });
  const last = from + probe.rowsInline - 1;
  return {
    content: written.content,
    truncated,
    card,
    summary: lines.length === 0 ? `Read ${read.alpha_version_id}: the source is empty`
      : `Read lines ${from}–${last} of ${lines.length} of ${read.alpha_version_id} (${read.source_digest.slice(0, 15)}…)${next ? `; more from line ${next}` : ""}`,
  };
}

export const READ_ALPHA_SOURCE_TOOLS: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "research.read_alpha_source": { pin: { kind: "ALPHA_VERSION", argument: "alpha_version_id" }, execute: readAlphaSource },
});
