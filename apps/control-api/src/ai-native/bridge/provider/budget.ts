import type { ProviderConnection } from "./connections";

/** Exact USD arithmetic, eight fractional digits; never float an authorization balance. */
export function usdUnits(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, "0"));
}
export function maximumRequestSpend(c: ProviderConnection, now: number): bigint | null {
  const g = c.dispatch_grant, p = g?.pricing_ceiling;
  if (!g || !p || Date.parse(p.expires_at) <= now) return null;
  // Reserve an entire model context at the highest approved input rate, plus the
  // requested maximum output. No tokenizer estimate or expected cache saving is used.
  const numerator = BigInt(p.model_context_tokens) * usdUnits(p.input_usd_per_million)
    + BigInt(g.max_output_tokens) * usdUnits(p.output_usd_per_million);
  return (numerator + 999_999n) / 1_000_000n;
}
