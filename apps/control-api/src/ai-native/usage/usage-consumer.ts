/**
 * Usage consumer (API_AND_TOOL §8, handoff §14.9).
 *
 * Each bridge `usage.updated` receipt is stored once per
 * `(attempt_id, provider_request_ref, usage_revision)`; aggregation takes the
 * latest cumulative snapshot per provider request (a non-cumulative receipt
 * adds) and then sums provider requests. `input_total` is
 * `ordinary + cache_read + cache_write` only when all three are known.
 *
 * What it never does: it never sums every `usage.updated` (a reconnect replay
 * is not new usage: fixture `transcript_reconnect` totals 2950, not 6250;
 * S11-C1: nor a second copy of one revision), never turns an unreported
 * quantity into 0 (0 only when the bridge says CONFIRMED_ABSENT), never
 * treats an ESTIMATED receipt as reported, and never prices anything (the
 * receipt carries `pricing_ref` only).
 */

import type { BridgeUsageBasis, UsageReceiptV1 } from "../bridge/contract";
import { newAiNativeId } from "../ids";
import type { AiNativeUsageAvailability, AiNativeUsageCounters } from "../session.contract";
import type { AiNativeTx, UsageReceiptRow } from "../session.store";
// S8-D1 (DX-246)
import { receiptFacts } from "./facts";

export interface NormalizedUsage {
  ordinary_input_tokens: number | null;
  cache_read_input_tokens: number | null;
  cache_write_input_tokens: number | null;
  output_tokens: number | null;
  availability: AiNativeUsageAvailability;
  cumulative: boolean;
  final: boolean;
}

const KNOWN: ReadonlySet<BridgeUsageBasis> = new Set(["REPORTED", "DERIVED", "CONFIRMED_ABSENT"]);

function known(value: number | null, basis: BridgeUsageBasis): number | null {
  if (!KNOWN.has(basis)) return null;
  if (value === null) return basis === "CONFIRMED_ABSENT" ? 0 : null;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function normalizeReceipt(receipt: UsageReceiptV1): NormalizedUsage {
  const final = receipt.marker === "FINAL";
  // FINAL and CUMULATIVE_SNAPSHOT both describe the whole provider request so far.
  const cumulative = receipt.marker === "CUMULATIVE_SNAPSHOT" || final;
  if (receipt.availability === "ESTIMATED") {
    return {
      ordinary_input_tokens: null,
      cache_read_input_tokens: null,
      cache_write_input_tokens: null,
      output_tokens: null,
      availability: "UNKNOWN",
      cumulative,
      final,
    };
  }
  const q = receipt.quantities;
  const b = receipt.category_basis;
  const bucketSum = q.cache_write_buckets.length > 0
    ? q.cache_write_buckets.reduce((sum, bucket) => sum + bucket.tokens, 0)
    : null;
  const counts = {
    ordinary_input_tokens: known(q.ordinary_input_tokens, b.ordinary_input),
    cache_read_input_tokens: known(q.cache_read_input_tokens, b.cache_read),
    cache_write_input_tokens: known(q.cache_write_input_tokens ?? bucketSum, b.cache_write),
    output_tokens: known(q.output_tokens, b.output),
  };
  const values = Object.values(counts);
  const availability: AiNativeUsageAvailability = values.every((value) => value !== null)
    ? "REPORTED"
    : values.some((value) => value !== null)
      ? "PARTIAL"
      : receipt.availability === "NOT_REPORTED" ? "NOT_REPORTED" : "UNKNOWN";
  return { ...counts, availability, cumulative, final };
}

type CounterKey = "ordinary_input_tokens" | "cache_read_input_tokens" | "cache_write_input_tokens" | "output_tokens";
const COUNTER_KEYS: readonly CounterKey[] = ["ordinary_input_tokens", "cache_read_input_tokens", "cache_write_input_tokens", "output_tokens"];

export interface AggregatedUsage {
  availability: AiNativeUsageAvailability;
  counters: AiNativeUsageCounters;
  receipts: number;
  final: boolean;
}

type ReceiptLike = Pick<UsageReceiptRow, "provider_request_ref" | "usage_revision" | "cumulative" | "final" | "availability" | CounterKey>
  // S8-D1-F1: the attempt is part of the request key (stored rows always carry it).
  & { attempt_id?: string };

/** S8-D1-F1: one provider request = (attempt, provider_request_ref); equal refs of two attempts never collapse. */
const requestKey = (receipt: ReceiptLike) =>
  receipt.attempt_id === undefined ? receipt.provider_request_ref : `${receipt.attempt_id}\u0000${receipt.provider_request_ref}`;

const add = (left: number | null, right: number | null) => (left === null || right === null ? null : left + right);

/**
 * S12-P16 (DX-369 b, QE-T071): a total over receipts says nothing about an attempt that reported none, so with such an attempt a
 * REPORTED total is a lower bound and reads PARTIAL. The counters stay the sum of what was reported.
 */
export function coveredAvailability(total: AiNativeUsageAvailability, attemptIds: readonly string[], receipts: ReadonlyArray<{ attempt_id?: string }>): AiNativeUsageAvailability {
  if (total !== "REPORTED") return total;
  const reported = new Set(receipts.map((receipt) => receipt.attempt_id));
  return attemptIds.every((id) => reported.has(id)) ? total : "PARTIAL";
}

export function aggregateUsage(receipts: readonly ReceiptLike[]): AggregatedUsage {
  if (receipts.length === 0) {
    return {
      availability: "UNKNOWN",
      counters: { ordinary_input_tokens: null, cache_read_input_tokens: null, cache_write_input_tokens: null, input_total_tokens: null, output_tokens: null },
      receipts: 0,
      final: false,
    };
  }
  const byRequest = new Map<string, ReceiptLike[]>();
  // S11-C1 (A: §4.5, CA-19): one receipt per (request, usage_revision), the first seen, so a replayed delta never adds twice
  // (the store already inserts once per key; this keeps the read side exact for any caller).
  const seen = new Set<string>();
  for (const receipt of receipts) {
    const once = `${requestKey(receipt)}\u0000${receipt.usage_revision}`;
    if (seen.has(once)) continue;
    seen.add(once);
    byRequest.set(requestKey(receipt), [...(byRequest.get(requestKey(receipt)) ?? []), receipt]); // S8-D1-F1
  }
  const totals: Record<CounterKey, number | null> = { ordinary_input_tokens: 0, cache_read_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0 };
  let allFinal = true;
  for (const group of byRequest.values()) {
    const ordered = [...group].sort((left, right) => left.usage_revision - right.usage_revision);
    const running: Record<CounterKey, number | null> = { ordinary_input_tokens: 0, cache_read_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0 };
    for (const receipt of ordered) {
      for (const key of COUNTER_KEYS) running[key] = receipt.cumulative ? receipt[key] : add(running[key], receipt[key]);
    }
    for (const key of COUNTER_KEYS) totals[key] = add(totals[key], running[key]);
    allFinal &&= ordered[ordered.length - 1].final;
  }
  const values = COUNTER_KEYS.map((key) => totals[key]);
  const availability: AiNativeUsageAvailability = values.every((value) => value !== null)
    ? "REPORTED"
    : values.some((value) => value !== null)
      ? "PARTIAL"
      : receipts.every((receipt) => receipt.availability === "NOT_REPORTED") ? "NOT_REPORTED" : "UNKNOWN";
  const inputTotal = totals.ordinary_input_tokens === null || totals.cache_read_input_tokens === null || totals.cache_write_input_tokens === null
    ? null
    : totals.ordinary_input_tokens + totals.cache_read_input_tokens + totals.cache_write_input_tokens;
  return {
    availability,
    counters: { ...totals, input_total_tokens: inputTotal },
    receipts: receipts.length,
    final: allFinal,
  };
}

/** Public counters of one normalized receipt (`usage.updated` payload). */
export function receiptCounters(usage: Pick<NormalizedUsage, CounterKey>): AiNativeUsageCounters {
  const inputTotal = usage.ordinary_input_tokens === null || usage.cache_read_input_tokens === null || usage.cache_write_input_tokens === null
    ? null
    : usage.ordinary_input_tokens + usage.cache_read_input_tokens + usage.cache_write_input_tokens;
  return {
    ordinary_input_tokens: usage.ordinary_input_tokens,
    cache_read_input_tokens: usage.cache_read_input_tokens,
    cache_write_input_tokens: usage.cache_write_input_tokens,
    input_total_tokens: inputTotal,
    output_tokens: usage.output_tokens,
  };
}

export class AiNativeUsageConsumer {
  /** Insert-if-absent; returns the stored row and whether this call inserted it. */
  async record(tx: AiNativeTx, attemptId: string, receipt: UsageReceiptV1, at: number): Promise<{ row: UsageReceiptRow; inserted: boolean }> {
    const normalized = normalizeReceipt(receipt);
    const row: UsageReceiptRow = {
      usage_id: newAiNativeId("usg"),
      attempt_id: attemptId,
      provider_request_ref: receipt.provider_request_ref,
      receipt_ref: receipt.receipt_id,
      usage_revision: receipt.usage_revision,
      cumulative: normalized.cumulative,
      final: normalized.final,
      ordinary_input_tokens: normalized.ordinary_input_tokens,
      cache_read_input_tokens: normalized.cache_read_input_tokens,
      cache_write_input_tokens: normalized.cache_write_input_tokens,
      output_tokens: normalized.output_tokens,
      availability: normalized.availability,
      pricing_ref: receipt.cost.pricing_ref,
      raw_ref: receipt.raw_usage_ref,
      created_at: at,
    };
    const inserted = await tx.insertUsageReceipt(row);
    // S8-D1 (DX-246): one facts row in the same transaction, only for an inserted receipt and only under FEATURE_AI_NATIVE_USAGE_V2.
    if (inserted && tx.usageFactsEnabled()) {
      const facts = receiptFacts(row.usage_id, receipt, at);
      if (facts) await tx.insertUsageReceiptFacts(facts);
    }
    return { row, inserted };
  }
}
