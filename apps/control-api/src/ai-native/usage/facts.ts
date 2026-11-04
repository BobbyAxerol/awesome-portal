/**
 * S8-D1 (DX-246) · usage receipt facts: the part of a canonical bridge
 * receipt that the migration 145 row does not keep, as one migration 156
 * row. The usage consumer writes it in the receipt's transaction and only
 * when that receipt row was inserted (a replay writes nothing, HF-V11-23).
 *
 * What it never does: invent a value (every field is the receipt's own,
 * verbatim), keep a provider payload, or truncate buckets silently: more than
 * 16 write buckets keep none and mark the cost UNKNOWN, so a partial bucket
 * list can never be priced. A receipt whose facts would not pass the row
 * schema writes no facts row (its cost reads UNKNOWN) instead of failing the
 * usage commit.
 */

import type { UsageReceiptV1 } from "../bridge/contract";
import type { UsageReceiptFactsRow } from "../session.store";
import { AiNativeReceiptFactsRowSchema } from "./usage-v2.contract";

/** The largest bucket list a facts row keeps (DX-246, migration 156). */
export const AI_NATIVE_FACTS_MAX_BUCKETS = 16;

const safeCount = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** The facts row of one receipt, or null when the receipt cannot be described by the row schema. */
export function receiptFacts(usageId: string, receipt: UsageReceiptV1, at: number): UsageReceiptFactsRow | null {
  const buckets = receipt.quantities.cache_write_buckets ?? [];
  const tooMany = buckets.length > AI_NATIVE_FACTS_MAX_BUCKETS;
  const row: UsageReceiptFactsRow = {
    usage_id: usageId,
    model_profile_ref: receipt.model_profile_ref,
    mapping_version: receipt.mapping_version,
    usage_schema_ref: receipt.usage_schema_ref,
    receipt_availability: receipt.availability,
    cache_outcome: receipt.cache_outcome,
    category_basis: {
      ordinary_input: receipt.category_basis.ordinary_input,
      cache_read: receipt.category_basis.cache_read,
      cache_write: receipt.category_basis.cache_write,
      output: receipt.category_basis.output,
    },
    cache_write_buckets: tooMany ? [] : buckets.map((bucket) => ({ bucket_ref: bucket.bucket_ref, tokens: bucket.tokens })),
    reasoning_tokens_in_output: safeCount(receipt.quantities.reasoning_tokens_in_output),
    cost_state: tooMany ? "UNKNOWN" : receipt.cost.state,
    pricing_ref: receipt.cost.pricing_ref,
    created_at_utc_ms: at,
  };
  return AiNativeReceiptFactsRowSchema.safeParse(row).success ? row : null;
}
