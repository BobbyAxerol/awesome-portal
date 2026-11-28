/**
 * S8-D1 (DX-247, Q-12, H:1186-1196) · pricing snapshot port and cost-or-unknown.
 *
 * `AI_NATIVE_PRICING_SNAPSHOT` holds the Bobby-configured
 * `ai_native.pricing_snapshot.v1` file named by
 * `AI_NATIVE_PRICING_SNAPSHOT_PATH`, read once at boot and schema-validated.
 * An unset path, an unreadable file or an invalid document is a typed
 * absence (`PRICING_NOT_CONFIGURED`), never a boot failure.
 *
 * One provider request is priced only when its receipt says
 * PRICEABLE_BY_SNAPSHOT, names the configured snapshot's `pricing_ref` and
 * every needed counter is known:
 *   input  = U × uncached_input + R × cache_read + Σ_j W_j × price(bucket_j)
 *   output = O × output
 *   cost   = (input + output) / 1 000 000
 * Write buckets are priced per bucket (`cache_write_buckets[bucket_ref]`,
 * else `cache_write_default`); without buckets the whole write count takes
 * `cache_write_default`. Cache write is its own category, never priced again
 * as uncached input; reasoning tokens stay inside output and are never added.
 *
 * Arithmetic is BigInt fixed point: prices are parsed to 10^-18 units, sums
 * are kept exact (unit 10^-24 currency per token-price product) and rounded
 * once, half up, to the snapshot scale when a decimal string is rendered.
 * Reason precedence when a request is not priced: SUBSCRIPTION_QUOTA (the
 * receipt says so) → PRICING_NOT_CONFIGURED (no snapshot) → COUNTER_UNKNOWN
 * (a needed counter is null, or buckets disagree with the write total) →
 * PRICING_REF_MISMATCH (the receipt does not name this snapshot as its price
 * source, has no facts row, or uses a write bucket the snapshot does not
 * price) → PRICING_NOT_EFFECTIVE (S8-D1-F1: the snapshot names the receipt's
 * ref but its `effective_from_utc_ms` is after the receipt time, i.e. the
 * facts row's `created_at_utc_ms`; the v1 shape has no `effective_to`).
 *
 * What it never does: use a float, ship or default a price, turn an unknown
 * or a subscription into 0, or price a request twice.
 */

import { readFileSync } from "node:fs";

import type { Provider } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import type { AiNativeCostReason, AiNativeUsageCost } from "../session.contract";
import type { UsageReceiptFactsRow } from "../session.store";
import { type AiNativePricingSnapshot, AiNativePricingSnapshotSchema } from "./usage-v2.contract";

export const AI_NATIVE_PRICING_SNAPSHOT = Symbol("AI_NATIVE_PRICING_SNAPSHOT");

export type AiNativePricingSource =
  | { state: "CONFIGURED"; snapshot: AiNativePricingSnapshot }
  | { state: "ABSENT"; reason: "PRICING_NOT_CONFIGURED"; detail: "PATH_UNSET" | "UNREADABLE" | "INVALID" };

export const PRICING_ABSENT: AiNativePricingSource = Object.freeze({ state: "ABSENT", reason: "PRICING_NOT_CONFIGURED", detail: "PATH_UNSET" });

/** Read and validate the snapshot file once; every failure is a typed absence (DX-247). */
export function loadPricingSnapshot(path: string, read: (path: string) => string = (file) => readFileSync(file, "utf8")): AiNativePricingSource {
  if (path.trim() === "") return PRICING_ABSENT;
  let raw: unknown;
  try {
    raw = JSON.parse(read(path));
  } catch (error) {
    return { state: "ABSENT", reason: "PRICING_NOT_CONFIGURED", detail: error instanceof SyntaxError ? "INVALID" : "UNREADABLE" };
  }
  const parsed = AiNativePricingSnapshotSchema.safeParse(raw);
  if (!parsed.success || Object.keys(parsed.data.per_million.cache_write_buckets).length > 16) {
    return { state: "ABSENT", reason: "PRICING_NOT_CONFIGURED", detail: "INVALID" };
  }
  return { state: "CONFIGURED", snapshot: parsed.data };
}

/** Module binding: read at boot from the configured path (never a network read, never a default price). */
export const AI_NATIVE_PRICING_SNAPSHOT_PROVIDER: Provider = {
  provide: AI_NATIVE_PRICING_SNAPSHOT,
  useFactory: (config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_USAGE_V2" | "AI_NATIVE_PRICING_SNAPSHOT_PATH">): AiNativePricingSource =>
    config.FEATURE_AI_NATIVE === "true" && config.FEATURE_AI_NATIVE_USAGE_V2 === "true" ? loadPricingSnapshot(config.AI_NATIVE_PRICING_SNAPSHOT_PATH) : PRICING_ABSENT,
  inject: [CONTROL_API_CONFIG],
};

// ------------------------------------------------------------- fixed point

const FRACTION_DIGITS = 18;
const PRICE_UNIT = 10n ** BigInt(FRACTION_DIGITS);
/** exact amount unit: tokens × price(10^-18) per million tokens → currency × 10^24. */
const EXACT_UNIT = PRICE_UNIT * 1_000_000n;

/** A schema-valid decimal string (`^[0-9]{1,30}(\.[0-9]{1,18})?$`) in 10^-18 units. */
export function parsePrice(value: string): bigint {
  const match = /^([0-9]{1,30})(?:\.([0-9]{1,18}))?$/.exec(value);
  if (!match) throw new Error("price is not a decimal string");
  return BigInt(match[1]) * PRICE_UNIT + BigInt((match[2] ?? "").padEnd(FRACTION_DIGITS, "0"));
}

/** Render an exact amount (unit 10^-24) at `scale` digits, rounded half up once. */
export function formatAmount(exact: bigint, scale: number): string {
  if (exact < 0n) throw new Error("amounts are never negative");
  const factor = 10n ** BigInt(scale);
  const scaled = (exact * factor + EXACT_UNIT / 2n) / EXACT_UNIT;
  if (scale === 0) return scaled.toString();
  const digits = scaled.toString().padStart(scale + 1, "0");
  return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

// ---------------------------------------------------------------- pricing

/** The counters of one provider request as the usage consumer aggregates them (null = unknown). */
export interface RequestCounters {
  ordinary_input_tokens: number | null;
  cache_read_input_tokens: number | null;
  cache_write_input_tokens: number | null;
  output_tokens: number | null;
}

export type RequestPrice =
  | { state: "PRICED"; exact: bigint }
  | { state: "UNKNOWN"; reason: Exclude<AiNativeCostReason, "SUBSCRIPTION_QUOTA"> }
  | { state: "SUBSCRIPTION_QUOTA_NOT_PRICED"; reason: "SUBSCRIPTION_QUOTA" };

/**
 * Price one provider request from its latest receipt facts (`null` = no facts
 * row), its aggregated counters and its effective write buckets (DX-247).
 */
export function priceReceipt(
  facts: Pick<UsageReceiptFactsRow, "cost_state" | "pricing_ref" | "created_at_utc_ms"> | null, // S8-D1-F1: + receipt time
  counters: RequestCounters,
  buckets: readonly { bucket_ref: string; tokens: number }[],
  source: AiNativePricingSource,
): RequestPrice {
  if (facts?.cost_state === "SUBSCRIPTION_QUOTA_NOT_PRICED") return { state: "SUBSCRIPTION_QUOTA_NOT_PRICED", reason: "SUBSCRIPTION_QUOTA" };
  if (source.state !== "CONFIGURED") return { state: "UNKNOWN", reason: "PRICING_NOT_CONFIGURED" };
  const { ordinary_input_tokens: u, cache_read_input_tokens: r, cache_write_input_tokens: w, output_tokens: o } = counters;
  if (u === null || r === null || w === null || o === null) return { state: "UNKNOWN", reason: "COUNTER_UNKNOWN" };
  if (buckets.length > 0 && buckets.reduce((sum, bucket) => sum + bucket.tokens, 0) !== w) return { state: "UNKNOWN", reason: "COUNTER_UNKNOWN" };
  const snapshot = source.snapshot;
  if (facts === null || facts.cost_state !== "PRICEABLE_BY_SNAPSHOT" || facts.pricing_ref !== snapshot.pricing_ref) {
    return { state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" };
  }
  // S8-D1-F1: a snapshot prices only receipts at or after its effective start.
  if (facts.created_at_utc_ms < snapshot.effective_from_utc_ms) return { state: "UNKNOWN", reason: "PRICING_NOT_EFFECTIVE" };
  const prices = snapshot.per_million;
  let write = 0n;
  if (buckets.length > 0) {
    for (const bucket of buckets) {
      const price = prices.cache_write_buckets[bucket.bucket_ref] ?? prices.cache_write_default;
      if (price === null || price === undefined) return { state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" };
      write += BigInt(bucket.tokens) * parsePrice(price);
    }
  } else if (w > 0) {
    if (prices.cache_write_default === null) return { state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" };
    write = BigInt(w) * parsePrice(prices.cache_write_default);
  }
  const exact = BigInt(u) * parsePrice(prices.uncached_input) + BigInt(r) * parsePrice(prices.cache_read) + write + BigInt(o) * parsePrice(prices.output);
  return { state: "PRICED", exact };
}

const REASON_ORDER: readonly AiNativeCostReason[] = ["PRICING_NOT_CONFIGURED", "COUNTER_UNKNOWN", "PRICING_REF_MISMATCH", "PRICING_NOT_EFFECTIVE", "SUBSCRIPTION_QUOTA"]; // S8-D1-F1
const firstReason = (reasons: readonly AiNativeCostReason[]): AiNativeCostReason =>
  REASON_ORDER.find((reason) => reasons.includes(reason)) ?? "COUNTER_UNKNOWN";

/** An attempt's exact cost (kept exact so aggregates round once). */
export type AttemptPrice =
  | { state: "PRICED"; exact: bigint }
  | { state: "UNKNOWN"; reason: AiNativeCostReason }
  | { state: "SUBSCRIPTION_QUOTA_NOT_PRICED"; reason: "SUBSCRIPTION_QUOTA" };

/**
 * Cost of one attempt from its provider requests. PRICED only when every
 * request is priced; an attempt with no request is UNKNOWN (no usage known,
 * never 0); otherwise the first reason in precedence order.
 */
export function priceAttempt(requests: readonly RequestPrice[], source: AiNativePricingSource): AttemptPrice {
  if (requests.length === 0) return { state: "UNKNOWN", reason: source.state === "CONFIGURED" ? "COUNTER_UNKNOWN" : "PRICING_NOT_CONFIGURED" };
  if (requests.every((request) => request.state === "PRICED")) {
    return { state: "PRICED", exact: requests.reduce((sum, request) => sum + (request as { exact: bigint }).exact, 0n) };
  }
  if (requests.every((request) => request.state === "SUBSCRIPTION_QUOTA_NOT_PRICED")) return { state: "SUBSCRIPTION_QUOTA_NOT_PRICED", reason: "SUBSCRIPTION_QUOTA" };
  return { state: "UNKNOWN", reason: firstReason(requests.flatMap((request) => (request.state === "PRICED" ? [] : [request.reason]))) };
}

const priced = (source: AiNativePricingSource) => (source.state === "CONFIGURED" ? source.snapshot : null);

/** The public cost of one attempt (no `priced_attempts` / `attempts`). */
export function attemptCost(price: AttemptPrice, source: AiNativePricingSource): AiNativeUsageCost {
  const snapshot = priced(source);
  if (price.state === "PRICED" && snapshot) {
    return { state: "PRICED", amount: formatAmount(price.exact, snapshot.scale), currency: snapshot.currency, pricing_ref: snapshot.pricing_ref,
      pricing_version: snapshot.version, reason: null };
  }
  return { state: price.state === "SUBSCRIPTION_QUOTA_NOT_PRICED" ? "SUBSCRIPTION_QUOTA_NOT_PRICED" : "UNKNOWN", amount: null, currency: null,
    pricing_ref: null, pricing_version: null, reason: price.state === "PRICED" ? "PRICING_NOT_CONFIGURED" : price.reason };
}

/**
 * Task / session / actor cost over attempts (failed attempts included,
 * H:1189-1191): PRICED with the exact sum rounded once when every attempt is
 * priced; PARTIAL (no amount) when only some are; UNKNOWN or
 * SUBSCRIPTION_QUOTA_NOT_PRICED when none is. Always carries
 * `priced_attempts` / `attempts`.
 */
export function aggregateCost(prices: readonly AttemptPrice[], source: AiNativePricingSource): AiNativeUsageCost {
  const snapshot = priced(source);
  const pricedCount = prices.filter((price) => price.state === "PRICED").length;
  const counts = { priced_attempts: pricedCount, attempts: prices.length };
  if (prices.length > 0 && pricedCount === prices.length && snapshot) {
    const exact = prices.reduce((sum, price) => sum + (price as { exact: bigint }).exact, 0n);
    return { state: "PRICED", amount: formatAmount(exact, snapshot.scale), currency: snapshot.currency, pricing_ref: snapshot.pricing_ref,
      pricing_version: snapshot.version, reason: null, ...counts };
  }
  const reasons = prices.flatMap((price) => (price.state === "PRICED" ? [] : [price.reason]));
  if (prices.length === 0) reasons.push(snapshot ? "COUNTER_UNKNOWN" : "PRICING_NOT_CONFIGURED");
  const allSubscription = prices.length > 0 && prices.every((price) => price.state === "SUBSCRIPTION_QUOTA_NOT_PRICED");
  return {
    state: pricedCount > 0 ? "PARTIAL" : allSubscription ? "SUBSCRIPTION_QUOTA_NOT_PRICED" : "UNKNOWN",
    amount: null,
    currency: pricedCount > 0 && snapshot ? snapshot.currency : null,
    pricing_ref: pricedCount > 0 && snapshot ? snapshot.pricing_ref : null,
    pricing_version: pricedCount > 0 && snapshot ? snapshot.version : null,
    reason: firstReason(reasons),
    ...counts,
  };
}
