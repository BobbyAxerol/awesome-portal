/**
 * Canonical JSON (sorted keys, no whitespace) and `sha256:<hex>` digests.
 * Used for context digests, prefix fingerprints and idempotency request
 * digests. It never hashes a clock value or a request id by itself.
 */

import { createHash } from "node:crypto";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

export function sha256Digest(value: unknown): string {
  const text = typeof value === "string" ? value : canonicalJson(value);
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

/**
 * S7-B2: the UTF-8 size of `value` as PostgreSQL renders `jsonb::text`
 * (`", "` and `": "` separators), the size the migration CHECKs measure
 * (`octet_length(payload::text)`), so a bound checked here holds there.
 */
export function jsonbTextBytes(value: unknown): number {
  if (value === null || value === undefined) return 4;
  if (typeof value !== "object") return Buffer.byteLength(JSON.stringify(value), "utf8");
  if (Array.isArray(value)) {
    if (value.length === 0) return 2;
    return 2 + value.reduce<number>((sum, item) => sum + jsonbTextBytes(item), 0) + 2 * (value.length - 1);
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined);
  if (entries.length === 0) return 2;
  return 2 + entries.reduce((sum, [key, item]) => sum + Buffer.byteLength(JSON.stringify(key), "utf8") + 2 + jsonbTextBytes(item), 0) + 2 * (entries.length - 1);
}
