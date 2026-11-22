/**
 * S8-D1 · usage v2 without a database: receipt facts, pricing snapshot and
 * cost-or-unknown, metrics with denominators, the widened usage read and
 * route S8-6 (DX-246…DX-248; HF-V11-20…-23 consumer half, HF-V11-25,
 * HF-V1-14 for actor totals).
 *
 * Proves: flag off → the S7 usage body and ETag byte for byte and no facts
 * row; one facts row per inserted receipt and none on a replay; the six
 * cache fixtures and three native-shaped canonical samples give the
 * documented counters, availability, facts, cost state and metrics; cost is
 * an exact decimal string from a configured snapshot (BigInt fixed point,
 * write buckets priced per bucket), and every other case is typed
 * (PRICING_REF_MISMATCH, COUNTER_UNKNOWN, SUBSCRIPTION_QUOTA,
 * PRICING_NOT_CONFIGURED), never 0; failed attempts count in task totals;
 * metrics are NOT_APPLICABLE on a zero denominator and UNKNOWN on an unknown
 * input; actor totals cover the actor's own sessions only, within the window,
 * `complete` false past 200 sessions.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { createControlApiApp } from "../src/app";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { UsageReceiptV1 } from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeUsageSummarySchema, type AiNativeUsageSummary } from "../src/ai-native/session.contract";
import type { SessionUsageRow, UsageReceiptFactsRow } from "../src/ai-native/session.store";
import { AI_NATIVE_FACTS_MAX_BUCKETS, receiptFacts } from "../src/ai-native/usage/facts";
import { cohortFilter, requestCacheHitRate, tokenCacheReadRate, usageMetrics, usageObservability, type MetricRequest } from "../src/ai-native/usage/metrics";
import {
  aggregateCost,
  type AiNativePricingSource,
  attemptCost,
  formatAmount,
  loadPricingSnapshot,
  parsePrice,
  priceAttempt,
  priceReceipt,
  PRICING_ABSENT,
} from "../src/ai-native/usage/pricing";
import { AiNativeUsageV2EnabledGuard } from "../src/ai-native/usage/usage.controller";
import { AiNativeActorUsageSummarySchema, AiNativeReceiptFactsRowSchema } from "../src/ai-native/usage/usage-v2.contract";
import { attemptUsageV2 } from "../src/ai-native/usage/usage-v2.service";
import { ACTOR_A, ACTOR_B, loadTranscript, usageHarness, WS_A, WS_B } from "./ai-native-benchmark.harness";
import { testConfig } from "./harness";

/** A labelled TEST snapshot (synthetic prices for these tests only; no price ships in the product, Q-12). */
const TEST_SNAPSHOT: AiNativePricingSource = {
  state: "CONFIGURED",
  snapshot: {
    schema_version: "ai_native.pricing_snapshot.v1",
    pricing_ref: "pricing_snapshot_example_ref",
    version: "test_only_v1",
    effective_from_utc_ms: 1_790_000_000_000,
    currency: "USD",
    scale: 6,
    per_million: { uncached_input: "1.000000", cache_read: "0.100000", cache_write_buckets: { write_bucket_short_ttl: "2.000000" }, cache_write_default: "1.250000", output: "5.000000" },
  },
};

const receiptOf = (name: string): UsageReceiptV1 =>
  (loadTranscript(name).find((item) => item.type === "usage.updated")!.payload as { receipt: UsageReceiptV1 }).receipt;
const nativeSample = (family: string): UsageReceiptV1 =>
  (JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, `native_usage_${family}_shaped.json`), "utf8")) as { expected_receipt: UsageReceiptV1 }).expected_receipt;

/** A transcript whose single receipt is replaced by `receipt` (the native-shaped samples have no transcript of their own). */
function withReceipt(receipt: UsageReceiptV1): Record<string, unknown>[] {
  return loadTranscript("cache_WARM_READ").map((item) => (item.type === "usage.updated" ? { ...item, payload: { receipt } } : item));
}

async function oneTurn(transcript: string | Record<string, unknown>[], pricing: AiNativePricingSource = TEST_SNAPSHOT) {
  const h = usageHarness({ pricing });
  const session = await h.createSession();
  if (typeof transcript === "string") await h.send(session.session_id, "hello", ACTOR_A, transcript);
  else {
    h.transcripts.plain_text = transcript;
    await h.messages.send(ACTOR_A, session.session_id, { client_message_id: h.key("msg"), idempotency_key: h.key("send"), text: "hello", mode: "ASK", context_revision: 1 });
    await h.worker.drain();
  }
  const usage = await h.usage(session.session_id);
  expect(AiNativeUsageSummarySchema.safeParse(usage.body).success, JSON.stringify(usage.body)).toBe(true);
  return { h, session, usage: usage.body, attempt: usage.body.tasks[0].attempts[0] };
}

describe("AI Native S8-D1 · flag off and receipt facts (DX-246)", () => {
  it("FEATURE_AI_NATIVE_USAGE_V2 off: the S7 usage body and ETag byte for byte, no facts row, no cost / metrics / provider fields", async () => {
    const run = async (usageV2: boolean | undefined) => {
      const h = usageHarness({ usageV2, provider: false, contextV1: false });
      const session = await h.createSession();
      await h.send(session.session_id, "fixture:reconnect");
      // Same clock position for the as_of value in both runs.
      h.clock.t = 1_793_000_000_000;
      return { h, read: await h.sessions.usage(ACTOR_A, session.session_id) };
    };
    const off = await run(false);
    expect(off.h.store.state.usage_facts ?? []).toEqual([]);
    const body = off.read.body as AiNativeUsageSummary;
    expect(JSON.stringify(body)).not.toMatch(/"cost"|"metrics"|"provider"|"facts"/);
    // The same service without a usage v2 reader at all (the S7 constructor).
    const s7 = usageHarness({ usageV2: false, provider: false, contextV1: false });
    const session = await s7.createSession();
    await s7.send(session.session_id, "fixture:reconnect");
    s7.clock.t = 1_793_000_000_000;
    const bare = new (s7.sessions.constructor as new (...args: unknown[]) => typeof s7.sessions)(s7.store, s7.fanout, s7.clock);
    const plain = await bare.usage(ACTOR_A, session.session_id);
    const strip = (value: AiNativeUsageSummary) => JSON.stringify({ ...value, session_id: "", tasks: value.tasks.map((task) => ({ ...task, task_id: "",
      attempts: task.attempts.map((attempt) => ({ ...attempt, attempt_id: "", turn_id: "" })) })) });
    expect(strip(body)).toBe(strip(plain.body));
    expect(off.read.etag.startsWith("\"an-usage-")).toBe(true);
    const on = await run(true);
    expect(on.read.etag.startsWith("\"an-usage-v2-")).toBe(true);
  });

  // S8-D1-F1: S7 counters key requests by (attempt, provider_request_ref) in both flag states.
  it("two sends on reused provider request refs sum both attempts (2400, not 1200), flag off and on, usage read and snapshot", async () => {
    for (const usageV2 of [false, true]) {
      const h = usageHarness({ usageV2, provider: usageV2, contextV1: usageV2 });
      const session = await h.createSession();
      await h.send(session.session_id, "one");
      await h.send(session.session_id, "two");
      const rows = h.store.state.usage;
      expect(new Set(rows.map((row) => row.attempt_id)).size).toBe(2);
      expect(new Set(rows.map((row) => row.provider_request_ref)).size).toBe(1);
      const body = (await h.sessions.usage(ACTOR_A, session.session_id)).body as AiNativeUsageSummary;
      const perAttempt = body.tasks.flatMap((task) => task.attempts.map((attempt) => attempt.counters.input_total_tokens));
      expect(perAttempt).toEqual([1200, 1200]);
      expect(body.counters.input_total_tokens).toBe(2400);
      const snapshot = (await h.sessions.snapshot(ACTOR_A, session.session_id, null)).body;
      expect(snapshot.usage_summary.input_total_tokens).toBe(2400);
    }
  });

  it("writes one facts row per inserted receipt in the receipt's transaction and none on a replay (reconnect: 3 receipts, 3 facts rows)", async () => {
    const h = usageHarness();
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:reconnect");
    expect(h.store.state.usage).toHaveLength(3);
    const facts = h.store.state.usage_facts ?? [];
    expect(facts.map((row) => row.usage_id).sort()).toEqual(h.store.state.usage.map((row) => row.usage_id).sort());
    for (const row of facts) expect(AiNativeReceiptFactsRowSchema.safeParse(row).success).toBe(true);
    expect(facts.map((row) => row.cache_outcome)).toEqual(["NO_READ_NO_WRITE", "NO_READ_NO_WRITE", "NO_READ_NO_WRITE"]);
    // The memory store keeps migration 156's FK and PK rules.
    await expect(h.store.withSystem((tx) => tx.insertUsageReceiptFacts(facts[0]))).rejects.toThrow("duplicate usage receipt facts");
    await expect(h.store.withSystem((tx) => tx.insertUsageReceiptFacts({ ...facts[0], usage_id: "usg_aaaaaaaaaaaaaaaaaaaa" }))).rejects.toThrow("need their receipt");
    expect(await h.store.withSystem((tx) => tx.usageFactsByUsageIds([facts[0].usage_id]))).toHaveLength(1);
    expect(await h.store.withSystem((tx) => tx.usageFactsByAttempts([h.store.state.usage[0].attempt_id]))).toHaveLength(3);
  });

  it("receiptFacts keeps the receipt's own values; more than 16 buckets keep none and mark the cost UNKNOWN; an invalid receipt writes no row", () => {
    const cold = receiptFacts("usg_aaaaaaaaaaaaaaaaaaaa", receiptOf("cache_COLD_WRITE"), 1_790_000_000_000)!;
    expect(cold).toMatchObject({ model_profile_ref: "profile_test_adapter_a", mapping_version: "usage_mapping_test_v1", usage_schema_ref: "test_adapter.usage.v1",
      receipt_availability: "REPORTED", cache_outcome: "COLD_WRITE", cache_write_buckets: [{ bucket_ref: "write_bucket_short_ttl", tokens: 8200 }],
      cost_state: "PRICEABLE_BY_SNAPSHOT", pricing_ref: "pricing_snapshot_example_ref", reasoning_tokens_in_output: null });
    const many = receiptOf("cache_COLD_WRITE");
    const buckets = Array.from({ length: AI_NATIVE_FACTS_MAX_BUCKETS + 1 }, (_, index) => ({ bucket_ref: `b${index}`, tokens: 1 }));
    expect(receiptFacts("usg_aaaaaaaaaaaaaaaaaaaa", { ...many, quantities: { ...many.quantities, cache_write_buckets: buckets } }, 1)).toMatchObject({ cache_write_buckets: [], cost_state: "UNKNOWN" });
    expect(receiptFacts("usg_aaaaaaaaaaaaaaaaaaaa", { ...many, model_profile_ref: "bad ref with spaces" }, 1)).toBeNull();
  });
});

describe("AI Native S8-D1 · cache fixtures and native-shaped samples (HF-V11-20…22 consumer half, HF-V11-25)", () => {
  const cases: Array<[string, { availability: string; total: number | null; outcome: string; cost: Record<string, unknown>; metrics: Record<string, unknown> }]> = [
    ["cache_COLD_WRITE", { availability: "REPORTED", total: 8600, outcome: "COLD_WRITE", cost: { state: "PRICED", amount: "0.017825" },
      metrics: { token_cache_read_rate: { state: "MEASURED", numerator: 0, denominator: 8600 }, request_cache_hit_rate: { state: "MEASURED", numerator: 0, denominator: 1 } } }],
    ["cache_WARM_READ", { availability: "REPORTED", total: 8600, outcome: "WARM_READ", cost: { state: "PRICED", amount: "0.002210" },
      metrics: { token_cache_read_rate: { state: "MEASURED", numerator: 8200, denominator: 8600 }, request_cache_hit_rate: { state: "MEASURED", numerator: 1, denominator: 1 } } }],
    ["cache_PARTIAL_READ", { availability: "REPORTED", total: 8600, outcome: "PARTIAL_READ", cost: { state: "PRICED", amount: "0.008060" },
      metrics: { token_cache_read_rate: { state: "MEASURED", numerator: 5100, denominator: 8600 } } }],
    ["cache_NO_CACHE_SUPPORT", { availability: "REPORTED", total: 8600, outcome: "NO_CACHE_SUPPORT", cost: { state: "PRICED", amount: "0.009650" },
      metrics: { token_cache_read_rate: { state: "MEASURED", numerator: 0, denominator: 8600 } } }],
    ["cache_CACHE_OPTION_REJECTED", { availability: "REPORTED", total: 8600, outcome: "CACHE_OPTION_REJECTED", cost: { state: "PRICED", amount: "0.009605" },
      metrics: { usage_observability: { state: "MEASURED", numerator: 1, denominator: 1 } } }],
    ["cache_USAGE_NOT_REPORTED", { availability: "NOT_REPORTED", total: null, outcome: "USAGE_NOT_REPORTED", cost: { state: "UNKNOWN", amount: null, reason: "COUNTER_UNKNOWN" },
      metrics: { token_cache_read_rate: { state: "UNKNOWN", numerator: null, denominator: null }, request_cache_hit_rate: { state: "UNKNOWN", numerator: null, denominator: null },
        usage_observability: { state: "MEASURED", numerator: 0, denominator: 1 } } }],
  ];
  for (const [name, want] of cases) {
    it(`${name}: counters, availability, facts, cost and metrics`, async () => {
      const { usage, attempt } = await oneTurn(name);
      expect(attempt.availability).toBe(want.availability);
      expect(attempt.counters.input_total_tokens).toBe(want.total);
      expect(attempt.facts).toMatchObject({ cache_outcome: want.outcome, mapping_version: "usage_mapping_test_v1" });
      expect(attempt.cost).toMatchObject(want.cost);
      expect(attempt.provider).toMatchObject({ model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER", selection_source: "ONLY_ADMITTED" });
      expect(usage.tasks[0].metrics).toMatchObject(want.metrics);
      expect(usage.metrics).toEqual(usage.tasks[0].metrics);
      expect(usage.cost).toMatchObject({ ...want.cost, priced_attempts: want.cost.state === "PRICED" ? 1 : 0, attempts: 1 });
      if (want.cost.state === "PRICED") expect(attempt.cost).toMatchObject({ currency: "USD", pricing_ref: "pricing_snapshot_example_ref", pricing_version: "test_only_v1", reason: null });
    });
  }

  const native: Array<[string, { ordinary: number | null; read: number | null; write: number | null; total: number | null; token: Record<string, unknown> }]> = [
    ["openai", { ordinary: null, read: 5100, write: 3100, total: null, token: { state: "UNKNOWN", numerator: null, denominator: null } }],
    ["claude", { ordinary: 400, read: 5100, write: 3100, total: 8600, token: { state: "MEASURED", numerator: 5100, denominator: 8600 } }],
    ["deepseek", { ordinary: 3500, read: 5100, write: null, total: null, token: { state: "UNKNOWN", numerator: null, denominator: null } }],
  ];
  for (const [family, want] of native) {
    it(`native ${family}-shaped sample: unknown stays null, PARTIAL, cost COUNTER_UNKNOWN, hit rate from the reported read`, async () => {
      const { usage, attempt } = await oneTurn(withReceipt(nativeSample(family)));
      expect(attempt.counters).toEqual({ ordinary_input_tokens: want.ordinary, cache_read_input_tokens: want.read, cache_write_input_tokens: want.write,
        input_total_tokens: want.total, output_tokens: null });
      expect(attempt.availability).toBe("PARTIAL");
      expect(attempt.facts).toEqual({ mapping_version: "usage_mapping_test_v1", cache_outcome: "UNKNOWN", receipt_availability: "PARTIAL" });
      expect(attempt.cost).toMatchObject({ state: "UNKNOWN", amount: null, reason: "COUNTER_UNKNOWN" });
      expect(usage.metrics).toEqual({ token_cache_read_rate: want.token, request_cache_hit_rate: { state: "MEASURED", numerator: 1, denominator: 1 },
        usage_observability: { state: "MEASURED", numerator: 0, denominator: 1 } });
    });
  }
});

describe("AI Native S8-D1 · pricing snapshot and cost-or-unknown (DX-247)", () => {
  const facts = (over: Partial<UsageReceiptFactsRow> = {}): Pick<UsageReceiptFactsRow, "cost_state" | "pricing_ref" | "created_at_utc_ms"> =>
    ({ cost_state: "PRICEABLE_BY_SNAPSHOT", pricing_ref: "pricing_snapshot_example_ref", created_at_utc_ms: 1_792_000_000_000, ...over });
  const known = { ordinary_input_tokens: 400, cache_read_input_tokens: 5100, cache_write_input_tokens: 3100, output_tokens: 190 };

  it("worked receipt (PARTIAL_READ): 400 × 1 + 5100 × 0.1 + 3100 × 2 (bucket) + 190 × 5 = 8060 per million → \"0.008060\"", () => {
    const price = priceReceipt(facts(), known, [{ bucket_ref: "write_bucket_short_ttl", tokens: 3100 }], TEST_SNAPSHOT);
    expect(price).toEqual({ state: "PRICED", exact: 8060n * 10n ** 18n });
    expect(attemptCost(priceAttempt([price], TEST_SNAPSHOT), TEST_SNAPSHOT)).toEqual({ state: "PRICED", amount: "0.008060", currency: "USD",
      pricing_ref: "pricing_snapshot_example_ref", pricing_version: "test_only_v1", reason: null });
    // Without buckets the whole write count takes cache_write_default (1.25): 400 + 510 + 3875 + 950 = 5735.
    expect(priceReceipt(facts(), known, [], TEST_SNAPSHOT)).toEqual({ state: "PRICED", exact: 5735n * 10n ** 18n });
  });

  it("BigInt fixed point: exact decimal strings, half-up rounding once at the snapshot scale, no float", () => {
    expect(parsePrice("0.000000000000000001")).toBe(1n);
    expect(parsePrice("12.5")).toBe(12_500_000_000_000_000_000n);
    expect(formatAmount(2_210n * 10n ** 18n, 6)).toBe("0.002210");
    // The exact unit is 10^-24 of the currency (token × 10^-18 price per million tokens).
    expect(formatAmount(5n * 10n ** 23n, 0)).toBe("1");
    expect(formatAmount(4n * 10n ** 23n, 0)).toBe("0");
    expect(formatAmount(5n * 10n ** 5n, 18)).toBe("0.000000000000000001");
    // 3 attempts of 1 token at 0.0000005 / M each round once on the sum, never per attempt.
    const third = { state: "PRICED" as const, exact: 500_000_000_000n };
    const scale12: AiNativePricingSource = { ...TEST_SNAPSHOT, snapshot: { ...(TEST_SNAPSHOT as { snapshot: object }).snapshot, scale: 12 } } as AiNativePricingSource;
    expect(aggregateCost([third, third, third], scale12)).toMatchObject({ state: "PRICED", amount: "0.000000000002", priced_attempts: 3, attempts: 3 });
    expect(() => parsePrice("1e-3")).toThrow();
  });

  it("typed states: ref mismatch, unknown counter, subscription, no snapshot, unpriced bucket, inconsistent buckets — never 0", () => {
    expect(priceReceipt(facts({ pricing_ref: "another_snapshot" }), known, [], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" });
    expect(priceReceipt(facts({ cost_state: "UNKNOWN", pricing_ref: null }), known, [], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" });
    expect(priceReceipt(null, known, [], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" });
    expect(priceReceipt(facts(), { ...known, output_tokens: null }, [], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "COUNTER_UNKNOWN" });
    expect(priceReceipt(facts({ cost_state: "SUBSCRIPTION_QUOTA_NOT_PRICED", pricing_ref: null }), known, [], PRICING_ABSENT))
      .toEqual({ state: "SUBSCRIPTION_QUOTA_NOT_PRICED", reason: "SUBSCRIPTION_QUOTA" });
    expect(priceReceipt(facts(), known, [], PRICING_ABSENT)).toEqual({ state: "UNKNOWN", reason: "PRICING_NOT_CONFIGURED" });
    expect(priceReceipt(facts(), known, [{ bucket_ref: "write_bucket_long_ttl", tokens: 3100 }],
      { ...TEST_SNAPSHOT, snapshot: { ...(TEST_SNAPSHOT as { snapshot: { per_million: object } }).snapshot, per_million: { uncached_input: "1", cache_read: "0.1", cache_write_buckets: {}, cache_write_default: null, output: "5" } } } as AiNativePricingSource))
      .toEqual({ state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" });
    expect(priceReceipt(facts(), known, [{ bucket_ref: "write_bucket_short_ttl", tokens: 3000 }], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "COUNTER_UNKNOWN" });
    const subscription = attemptCost(priceAttempt([{ state: "SUBSCRIPTION_QUOTA_NOT_PRICED", reason: "SUBSCRIPTION_QUOTA" }], PRICING_ABSENT), PRICING_ABSENT);
    expect(subscription).toEqual({ state: "SUBSCRIPTION_QUOTA_NOT_PRICED", amount: null, currency: null, pricing_ref: null, pricing_version: null, reason: "SUBSCRIPTION_QUOTA" });
    expect(attemptCost(priceAttempt([], PRICING_ABSENT), PRICING_ABSENT)).toMatchObject({ state: "UNKNOWN", amount: null, reason: "PRICING_NOT_CONFIGURED" });
    expect(aggregateCost([], TEST_SNAPSHOT)).toMatchObject({ state: "UNKNOWN", amount: null, reason: "COUNTER_UNKNOWN", priced_attempts: 0, attempts: 0 });
    expect(aggregateCost([{ state: "PRICED", exact: 1n }, { state: "UNKNOWN", reason: "COUNTER_UNKNOWN" }], TEST_SNAPSHOT))
      .toMatchObject({ state: "PARTIAL", amount: null, currency: "USD", reason: "COUNTER_UNKNOWN", priced_attempts: 1, attempts: 2 });
  });

  // S8-D1-F1: the snapshot prices a receipt only from its effective start.
  it("effective date: a receipt before effective_from_utc_ms is UNKNOWN PRICING_NOT_EFFECTIVE (never 0); at the start it is priced", async () => {
    const from = 1_790_000_000_000;
    expect(priceReceipt(facts({ created_at_utc_ms: from - 1 }), known, [], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "PRICING_NOT_EFFECTIVE" });
    expect(priceReceipt(facts({ created_at_utc_ms: from }), known, [], TEST_SNAPSHOT)).toEqual({ state: "PRICED", exact: 5735n * 10n ** 18n });
    // Precedence: a ref mismatch or an unknown counter is reported before the date.
    expect(priceReceipt(facts({ created_at_utc_ms: from - 1, pricing_ref: "another_snapshot" }), known, [], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "PRICING_REF_MISMATCH" });
    expect(priceReceipt(facts({ created_at_utc_ms: from - 1 }), { ...known, output_tokens: null }, [], TEST_SNAPSHOT)).toEqual({ state: "UNKNOWN", reason: "COUNTER_UNKNOWN" });
    expect(aggregateCost([{ state: "PRICED", exact: 1n }, { state: "UNKNOWN", reason: "PRICING_NOT_EFFECTIVE" }], TEST_SNAPSHOT))
      .toMatchObject({ state: "PARTIAL", amount: null, reason: "PRICING_NOT_EFFECTIVE", priced_attempts: 1, attempts: 2 });
    // End to end: a snapshot effective after the receipt's recorded time.
    const later: AiNativePricingSource = { ...TEST_SNAPSHOT, snapshot: { ...(TEST_SNAPSHOT as { snapshot: object }).snapshot, effective_from_utc_ms: 1_799_000_000_000 } } as AiNativePricingSource;
    const { usage, attempt } = await oneTurn("cache_WARM_READ", later);
    expect(attempt.cost).toEqual({ state: "UNKNOWN", amount: null, currency: null, pricing_ref: null, pricing_version: null, reason: "PRICING_NOT_EFFECTIVE" });
    expect(usage.cost).toMatchObject({ state: "UNKNOWN", amount: null, reason: "PRICING_NOT_EFFECTIVE", priced_attempts: 0, attempts: 1 });
  });

  it("loads the snapshot once: unset, unreadable, invalid JSON or schema → typed absence PRICING_NOT_CONFIGURED, never a boot failure", () => {
    expect(loadPricingSnapshot("")).toEqual({ state: "ABSENT", reason: "PRICING_NOT_CONFIGURED", detail: "PATH_UNSET" });
    expect(loadPricingSnapshot("/nonexistent/ai-native-pricing.json")).toMatchObject({ state: "ABSENT", detail: "UNREADABLE" });
    expect(loadPricingSnapshot("x", () => "{not json")).toMatchObject({ state: "ABSENT", detail: "INVALID" });
    expect(loadPricingSnapshot("x", () => JSON.stringify({ ...(TEST_SNAPSHOT as { snapshot: object }).snapshot, scale: 1.5 }))).toMatchObject({ state: "ABSENT", detail: "INVALID" });
    expect(loadPricingSnapshot("x", () => JSON.stringify({ ...(TEST_SNAPSHOT as { snapshot: object }).snapshot, extra: 1 }))).toMatchObject({ state: "ABSENT", detail: "INVALID" });
    expect(loadPricingSnapshot("x", () => JSON.stringify((TEST_SNAPSHOT as { snapshot: object }).snapshot))).toEqual(TEST_SNAPSHOT);
    const sample = JSON.parse(readFileSync(resolve(__dirname, "../../../packages/contracts/ai-native/provider/samples/pricing-snapshot.json"), "utf8")) as { documents: Record<string, unknown> };
    expect(loadPricingSnapshot("x", () => JSON.stringify(sample.documents["ai_native.pricing_snapshot.v1"]))).toMatchObject({ state: "CONFIGURED" });
  });

  it("the default deployment (no snapshot) reads every cost UNKNOWN PRICING_NOT_CONFIGURED, matching sample usage-v2-unknown", async () => {
    const { usage, attempt } = await oneTurn("cache_WARM_READ", PRICING_ABSENT);
    const sample = JSON.parse(readFileSync(resolve(__dirname, "../../../packages/contracts/ai-native/provider/samples/usage-v2-unknown.json"), "utf8")) as
      { responses: { aiNativeUsageGetV1: AiNativeUsageSummary } };
    const want = sample.responses.aiNativeUsageGetV1;
    expect(attempt.cost).toEqual(want.tasks[0].attempts[0].cost);
    expect(usage.metrics).toEqual(want.metrics);
    expect({ ...usage.cost, priced_attempts: undefined, attempts: undefined }).toMatchObject({ ...want.cost });
    expect(attempt.facts).toEqual(want.tasks[0].attempts[0].facts);
    expect(attempt.provider).toMatchObject({ ...want.tasks[0].attempts[0].provider, capability_revision: "cap_rev_0001" });
  });

  it("failed attempts count in task totals (H:1189-1191): two failed timeout attempts are both priced", async () => {
    const h = usageHarness({ pricing: TEST_SNAPSHOT });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "fixture:timeout");
    await h.messages.retry(ACTOR_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    await h.worker.drain();
    const usage = (await h.usage(session.session_id)).body;
    const attempts = usage.tasks[0].attempts;
    expect(attempts).toHaveLength(2);
    expect(Object.values(h.store.state.attempts).map((row) => row.status)).toEqual(["FAILED", "FAILED"]);
    for (const attempt of attempts) expect(attempt.cost?.state).toBe("PRICED");
    const sum = attempts.reduce((total, attempt) => total + BigInt(attempt.cost!.amount!.replace(".", "")), 0n);
    expect(usage.tasks[0].cost).toMatchObject({ state: "PRICED", priced_attempts: 2, attempts: 2 });
    expect(BigInt(usage.tasks[0].cost!.amount!.replace(".", ""))).toBe(sum);
  });
});

describe("AI Native S8-D1 · metrics with denominators (DX-248, H:1194)", () => {
  const request = (over: Partial<MetricRequest>): MetricRequest =>
    ({ attempt_id: "att_x", provider_request_ref: "p", model_profile_ref: "profile_test_adapter_a", cache_read_input_tokens: 0, input_total_tokens: 0, usable: true, ...over });

  it("zero denominator → NOT_APPLICABLE; any needed unknown → UNKNOWN; no request → NOT_APPLICABLE", () => {
    expect(tokenCacheReadRate([request({})])).toEqual({ state: "NOT_APPLICABLE", numerator: 0, denominator: 0 });
    expect(tokenCacheReadRate([])).toEqual({ state: "NOT_APPLICABLE", numerator: 0, denominator: 0 });
    expect(tokenCacheReadRate([request({ input_total_tokens: 10 }), request({ input_total_tokens: null })])).toEqual({ state: "UNKNOWN", numerator: null, denominator: null });
    expect(requestCacheHitRate([])).toEqual({ state: "NOT_APPLICABLE", numerator: 0, denominator: 0 });
    expect(requestCacheHitRate([request({ cache_read_input_tokens: null })])).toEqual({ state: "UNKNOWN", numerator: null, denominator: null });
    expect(usageObservability([])).toEqual({ state: "NOT_APPLICABLE", numerator: 0, denominator: 0 });
  });

  it("worked example (WARM_READ + COLD_WRITE + NO_CACHE_SUPPORT + one started attempt without a receipt)", () => {
    const requests = [
      request({ cache_read_input_tokens: 8200, input_total_tokens: 8600 }),
      request({ cache_read_input_tokens: 0, input_total_tokens: 8600 }),
      request({ cache_read_input_tokens: 0, input_total_tokens: 8600 }),
    ];
    expect(usageMetrics(requests)).toEqual({
      token_cache_read_rate: { state: "MEASURED", numerator: 8200, denominator: 25800 },
      request_cache_hit_rate: { state: "MEASURED", numerator: 1, denominator: 3 },
      usage_observability: { state: "MEASURED", numerator: 3, denominator: 3 },
    });
    const unobserved = request({ provider_request_ref: null, cache_read_input_tokens: null, input_total_tokens: null, usable: false });
    expect(usageMetrics([...requests, unobserved])).toEqual({
      token_cache_read_rate: { state: "UNKNOWN", numerator: null, denominator: null },
      request_cache_hit_rate: { state: "MEASURED", numerator: 1, denominator: 3 },
      usage_observability: { state: "MEASURED", numerator: 3, denominator: 4 },
    });
  });

  it("cohort filters: WHOLE, CACHE_CAPABLE by bound profile, WARM_REPEAT by predefined ids", () => {
    const definition = { cacheSupportedProfiles: new Set(["profile_test_adapter_a"]), warmRepeatCaseIds: new Set(["BM-CWE-01:warm"]) };
    const rows = [request({ case_id: "BM-CWE-01:warm" }), request({ model_profile_ref: "profile_paid_api_example", case_id: "BM-CWE-01:*" }), request({ model_profile_ref: null })];
    expect(rows.filter(cohortFilter("WHOLE", definition))).toHaveLength(3);
    expect(rows.filter(cohortFilter("CACHE_CAPABLE", definition))).toEqual([rows[0]]);
    expect(rows.filter(cohortFilter("WARM_REPEAT", definition))).toEqual([rows[0]]);
  });

  it("a reconnect replay is one request; an attempt without a receipt is unobserved only when the bridge started it", () => {
    const rows = (loadTranscript("transcript_reconnect").filter((item) => item.type === "usage.updated") as Array<{ payload: { receipt: UsageReceiptV1 } }>)
      .map((item, index): SessionUsageRow => ({ usage_id: `usg_${String(index).padStart(20, "a")}`, attempt_id: "att_x", provider_request_ref: item.payload.receipt.provider_request_ref,
        receipt_ref: item.payload.receipt.receipt_id, usage_revision: item.payload.receipt.usage_revision, cumulative: true, final: item.payload.receipt.marker === "FINAL",
        ordinary_input_tokens: item.payload.receipt.quantities.ordinary_input_tokens, cache_read_input_tokens: 0, cache_write_input_tokens: 0,
        output_tokens: item.payload.receipt.quantities.output_tokens, availability: "REPORTED", pricing_ref: null, raw_ref: null, created_at: index, turn_id: "trn_x", task_id: "tsk_x" }));
    const usage = attemptUsageV2({ attempt_id: "att_x", started: true, model_profile_ref: null }, rows, new Map(), PRICING_ABSENT);
    expect(rows).toHaveLength(4);
    expect(usage.requests.map((row) => [row.provider_request_ref, row.input_total_tokens])).toEqual([["preq_reconnect_s0", 1300], ["preq_reconnect_s1", 1650]]);
    expect(attemptUsageV2({ attempt_id: "att_y", started: true, model_profile_ref: null }, [], new Map(), PRICING_ABSENT).requests).toHaveLength(1);
    expect(attemptUsageV2({ attempt_id: "att_z", started: false, model_profile_ref: null }, [], new Map(), PRICING_ABSENT).requests).toHaveLength(0);
  });
});

describe("AI Native S8-D1 · actor totals, route S8-6 (DX-248, Q-15, HF-V1-14)", () => {
  it("own sessions only: user B's sessions are invisible to A; totals sum per attempt; the body is schema-valid", async () => {
    const h = usageHarness({ pricing: TEST_SNAPSHOT });
    const a1 = await h.createSession(ACTOR_A, WS_A);
    const a2 = await h.createSession(ACTOR_A, WS_A);
    const b1 = await h.createSession(ACTOR_B, WS_A);
    await h.send(a1.session_id, "one", ACTOR_A, "cache_WARM_READ");
    await h.send(a2.session_id, "two", ACTOR_A, "cache_COLD_WRITE");
    await h.send(b1.session_id, "three", ACTOR_B, "cache_PARTIAL_READ");
    const a = await h.usageV2.actorUsage(ACTOR_A, WS_A, undefined);
    expect(AiNativeActorUsageSummarySchema.safeParse(a.body).success, JSON.stringify(a.body)).toBe(true);
    expect(a.body).toMatchObject({ schema_version: "ai_native.actor_usage.v1", workspace_id: WS_A, sessions: 2, availability: "REPORTED", complete: true,
      counters: { input_total_tokens: 17200, cache_read_input_tokens: 8200 },
      cost: { state: "PRICED", amount: "0.020035", priced_attempts: 2, attempts: 2 },
      metrics: { token_cache_read_rate: { state: "MEASURED", numerator: 8200, denominator: 17200 }, request_cache_hit_rate: { state: "MEASURED", numerator: 1, denominator: 2 } } });
    const b = await h.usageV2.actorUsage(ACTOR_B, WS_A, undefined);
    expect(b.body).toMatchObject({ sessions: 1, counters: { input_total_tokens: 8600, cache_read_input_tokens: 5100 } });
    expect(a.etag).not.toBe(b.etag);
    // Another workspace: A has no session there; a non-member gets the neutral 404.
    expect((await h.usageV2.actorUsage(ACTOR_A, WS_B, undefined)).body).toMatchObject({ sessions: 0, availability: "UNKNOWN", counters: { input_total_tokens: null },
      cost: { state: "UNKNOWN", amount: null, attempts: 0 }, metrics: { usage_observability: { state: "NOT_APPLICABLE", numerator: 0, denominator: 0 } } });
    const error = await h.usageV2.actorUsage({ actorUserId: "usr_outsider" }, WS_A, undefined).then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiNativeError);
    expect((error as AiNativeError).status).toBe(404);
  });

  it("window: from_utc_ms bounds receipts and sessions, is clamped to AI_NATIVE_USAGE_ACTOR_WINDOW_MS, a future start is 400", async () => {
    const h = usageHarness({ windowMs: 600_000 });
    const old = await h.createSession();
    await h.send(old.session_id, "old", ACTOR_A, "cache_WARM_READ");
    const cut = h.clock.t + 1;
    const recent = await h.createSession();
    await h.send(recent.session_id, "new", ACTOR_A, "cache_COLD_WRITE");
    expect((await h.usageV2.actorUsage(ACTOR_A, WS_A, cut)).body).toMatchObject({ sessions: 1, from_utc_ms: cut, counters: { cache_read_input_tokens: 0, input_total_tokens: 8600 } });
    expect((await h.usageV2.actorUsage(ACTOR_A, WS_A, undefined)).body).toMatchObject({ sessions: 2 });
    h.clock.t += 700_000;
    const slid = (await h.usageV2.actorUsage(ACTOR_A, WS_A, 0)).body;
    expect(slid.from_utc_ms).toBe(slid.to_utc_ms - 600_000);
    expect(slid).toMatchObject({ sessions: 0, counters: { input_total_tokens: null }, complete: true });
    const future = await h.usageV2.actorUsage(ACTOR_A, WS_A, h.clock.t + 1_000_000).then(() => null, (caught: unknown) => caught);
    expect((future as AiNativeError).code).toBe("AI_NATIVE_USAGE_INVALID");
  });

  it("at most 200 sessions: complete false beyond", async () => {
    const h = usageHarness();
    const base = await h.createSession();
    const row = h.store.state.sessions[base.session_id];
    for (let index = 0; index < 200; index += 1) {
      const id = `ses_${String.fromCharCode(97 + (Math.floor(index / 676) % 26), 97 + (Math.floor(index / 26) % 26), 97 + (index % 26)).padStart(20, "q")}`;
      h.store.state.sessions[id] = { ...row, session_id: id, last_activity_at: row.last_activity_at - index - 1 };
    }
    const body = (await h.usageV2.actorUsage(ACTOR_A, WS_A, undefined)).body;
    expect(body).toMatchObject({ sessions: 200, complete: false });
  });

  it("S8-6 gate: FEATURE_AI_NATIVE_USAGE_V2 off → 404 AI_NATIVE_USAGE_V2_NOT_ENABLED before the session guard", () => {
    expect(() => new AiNativeUsageV2EnabledGuard({ FEATURE_AI_NATIVE_USAGE_V2: "false" }).canActivate()).toThrow(AiNativeError);
    try {
      new AiNativeUsageV2EnabledGuard({ FEATURE_AI_NATIVE_USAGE_V2: "false" }).canActivate();
    } catch (error) {
      expect(error).toMatchObject({ code: "AI_NATIVE_USAGE_V2_NOT_ENABLED", status: 404 });
    }
    expect(new AiNativeUsageV2EnabledGuard({ FEATURE_AI_NATIVE_USAGE_V2: "true" }).canActivate()).toBe(true);
  });

  it("boots the module: S8-6 answers 404 while the flag is off and 401 without a Portal session when on, even with an unreadable snapshot path", async () => {
    const boot = async (flags: Record<string, string>) => {
      const config = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", ...flags });
      const pool = new Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 200 });
      return { app: await createControlApiApp(config, pool), pool };
    };
    const off = await boot({ FEATURE_AI_NATIVE_USAGE_V2: "false" });
    const on = await boot({ FEATURE_AI_NATIVE_USAGE_V2: "true", AI_NATIVE_PRICING_SNAPSHOT_PATH: "/nonexistent/ai-native-pricing.json" });
    try {
      const url = `/api/v1/quantbt/ai-native/usage/actor?workspace_id=${WS_A}`;
      const closed = await off.app.inject({ method: "GET", url });
      expect(closed.statusCode).toBe(404);
      expect(closed.json().error.code).toBe("AI_NATIVE_USAGE_V2_NOT_ENABLED");
      expect((await on.app.inject({ method: "GET", url })).statusCode).toBe(401);
    } finally {
      for (const item of [off, on]) {
        await item.app.close();
        await item.pool.end();
      }
    }
  });
});
