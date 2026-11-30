import { canonicalJson } from "../context/canonical";
import { AiNativeReadReceiptSchema, type AiNativeReadReceipt } from "../session.contract";
import { ToolFailure } from "./tools";

/** Existing bridge v1 content bound; this envelope does not widen the wire schema. */
const MAX_CONTENT_CHARS = 32_768;

/** Only these fields of the server's validated receipt may leave with an authorized read. */
export interface ReadCitation {
  operation_id: AiNativeReadReceipt["operation_id"];
  ref: AiNativeReadReceipt["ref"];
  receipt_read_at_utc_ms: AiNativeReadReceipt["read_at_utc_ms"];
  complete: boolean;
  truncated: boolean;
  continuation: string | null;
}

export interface CitedReadContent {
  kind: "CITED_READ_RESULT";
  citation: ReadCitation;
  /** Verbatim tool data, not parsed, promoted to instructions or repaired. */
  content: string;
}

/**
 * ANPI-CITATION-01: invoked only after the gateway's authorization/egress gate
 * and a successful READ_AUTHORIZED executor. The whole receipt is validated,
 * but never serialized: profile record ids, absence text and unrelated card
 * metadata are not citation fields. Missing/non-read cards preserve old bytes.
 * Persist this content with the result; replay must reuse it, not regenerate it.
 */
export function citedReadContent(content: string, truncated: boolean, card: unknown): string {
  if (!card || typeof card !== "object" || !("kind" in card) || card.kind !== "READ_RECEIPT") return content;
  const parsed = AiNativeReadReceiptSchema.safeParse(card);
  if (!parsed.success || (truncated && parsed.data.complete)) {
    throw new ToolFailure("TOOL_RESULT_INVALID_RECEIPT", "The read receipt is invalid or inconsistent; no result was delivered.");
  }
  const receipt = parsed.data;
  const citation: ReadCitation = {
    operation_id: receipt.operation_id,
    ref: receipt.ref,
    receipt_read_at_utc_ms: receipt.read_at_utc_ms,
    complete: receipt.complete,
    truncated: receipt.truncated,
    continuation: receipt.continuation,
  };
  const envelope: CitedReadContent = { kind: "CITED_READ_RESULT", citation, content };
  const result = canonicalJson(envelope);
  if (result.length > MAX_CONTENT_CHARS) {
    throw new ToolFailure("TOOL_RESULT_TOO_LARGE", "The read result and citation exceed the tool-result limit; narrow the read.");
  }
  return result;
}
