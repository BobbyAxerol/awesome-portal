/**
 * Distinguishes machine-generated hash/UUID identifiers (e.g. `ts-unpinned:<hex>`,
 * UUIDs, `@v1@<hex>` compound keys) from short human-readable labels or version
 * numbers so dense board/table rows keep raw hashes out of primary subtitles and
 * expose them via tooltip and detail views instead.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPAQUE_PREFIX_RE = /^(?:ts-unpinned|alpha|dep|acct|va)@?\S*:[0-9a-f]{8,}|^(?:alpha|dep|acct|va)@v\d+@/i;
const LONG_HEX_RE = /\b[0-9a-f]{16,}\b/i;

export function isOpaqueId(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed === "") return false;
  return UUID_RE.test(trimmed) || OPAQUE_PREFIX_RE.test(trimmed) || trimmed.startsWith("ts-unpinned:") || LONG_HEX_RE.test(trimmed);
}

/**
 * Formats an internal deployment identifier (`dep@v1@4f867c3e...`, `ts-unpinned:...`, or UUID)
 * as a concise short tag (e.g. `OKX · short-4f867c`) when opaque, while keeping short human
 * identifiers unchanged and preserving the full ID on `title`.
 */
export function shortDeploymentId(id: string, venue?: string | null): string {
  const trimmed = id.trim();
  if (!isOpaqueId(trimmed)) return trimmed;
  let tag = trimmed;
  const depMatch = /^(?:dep|alpha|acct)@v\d+@([0-9a-f]{6,})/i.exec(trimmed);
  if (depMatch) {
    tag = `#${depMatch[1]!.slice(0, 6)}`;
  } else if (trimmed.startsWith("ts-unpinned:")) {
    tag = `#${trimmed.slice("ts-unpinned:".length, "ts-unpinned:".length + 6)}`;
  } else if (UUID_RE.test(trimmed)) {
    tag = `#${trimmed.slice(0, 6)}`;
  } else if (trimmed.length > 20 && LONG_HEX_RE.test(trimmed)) {
    const m = LONG_HEX_RE.exec(trimmed);
    tag = m ? `#${m[0].slice(0, 6)}` : `${trimmed.slice(0, 12)}…`;
  }
  return venue ? `${venue} · ${tag}` : tag;
}
