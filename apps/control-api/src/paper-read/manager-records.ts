import { CurrentSourceProxyError } from "../execution/current-source.proxy";

type Scalar = string | number | boolean | null;

/**
 * Bounded physical metadata the Edge answered with for ONE page. Nothing here
 * is synthesized: a field the Edge did not send is null. `catalogueSha256` is
 * the seal the Edge itself named (never a Core constant); the caller decides
 * whether that seal is acceptable for its profile.
 */
export interface ManagerPageProvenance {
  contractVersion: string | null;
  catalogueSha256: string | null;
  relation: string;
  asOf: string | null;
  /** What the Edge declared before Core downgraded a paged COMPLETE. */
  declaredCompleteness: ManagerPage["completeness"];
  /** A continuation cursor is present: this page is not the whole population. */
  hasMore: boolean;
  /** True when this page alone cannot be called complete (cursor present or not declared COMPLETE). */
  partial: boolean;
}

export interface ManagerPage {
  asOf: string | null;
  freshness: "FRESH" | "AGING" | "STALE" | "UNKNOWN";
  completeness: "COMPLETE" | "PARTIAL" | "UNKNOWN";
  items: Array<Record<string, Scalar | readonly Scalar[]>>;
  nextCursor: string | null;
  previousCursor?: string | null;
  exactTotal?: number | null;
  filteredTotal?: number | null;
  aggregates?: Record<string, Record<string, number>> | null;
  /** Physical metadata the Edge returned for this page; absent on aggregated/mirror pages. */
  provenance?: ManagerPageProvenance | null;
  /** Internal Portal resource-scope proof, emitted only by the local mirror. */
  scope?: {
    state: "EXACT" | "PARTIAL";
    reasonCode: string | null;
  } | null;
  projection?: {
    epoch: string;
    sequence: number;
    sourceCursor: string | null;
    payloadDigest: string;
    lastSuccessfulRefreshAt: string;
  } | null;
}

export interface ManagerReadContext {
  profileId: "PAPER_BINANCE_USDM" | "PAPER_DNSE_VNM" | "PAPER_OKX_SWAP" | "SANDBOX_BINANCE_USDM" | "SANDBOX_OKX_SWAP" | "LIVE_BINANCE_USDM" | "LIVE_OKX_SWAP";
  mode: "paper" | "sandbox" | "live";
  errorPrefix: "N22" | "N23";
}

const PAPER_CONTEXT: ManagerReadContext = {
  profileId: "PAPER_BINANCE_USDM",
  mode: "paper",
  errorPrefix: "N22",
};

/**
 * P4-D taxonomy (owner-approved): the DNSE/VN paper family reads under its
 * own profile context. A row published for one paper profile can never pass
 * the other's context check — PROFILE_CONTEXT_MISMATCH stays the wall.
 */
export const PAPER_DNSE_CONTEXT: ManagerReadContext = {
  profileId: "PAPER_DNSE_VNM",
  mode: "paper",
  errorPrefix: "N22",
};

/**
 * OKX Paper family (owner decision 2026-11-18, staged): reads under its own
 * profile context; a row published for another Paper profile never passes it.
 */
export const PAPER_OKX_CONTEXT: ManagerReadContext = {
  profileId: "PAPER_OKX_SWAP",
  mode: "paper",
  errorPrefix: "N22",
};

/** The context a Paper read validates rows against, by the profile it serves. */
export function paperReadContext(profileId: string | undefined): ManagerReadContext {
  return profileId === PAPER_OKX_CONTEXT.profileId ? PAPER_OKX_CONTEXT : PAPER_CONTEXT;
}

const FORBIDDEN_FIELD = /(?:^|_)(?:raw|secret|credential|password|token|dsn)(?:_|$)/i;
const FRESHNESS = new Set(["FRESH", "AGING", "STALE", "UNKNOWN"]);
const COMPLETENESS = new Set(["COMPLETE", "PARTIAL", "UNKNOWN"]);
const CATALOGUE_SEAL = /^sha256:[0-9a-f]{64}$/;

/** Lossless ordering of Manager INTEGER scalars. Never round a source row id. */
export function managerIntegerOrder(value: unknown): bigint | null {
  if (typeof value === "number") return Number.isSafeInteger(value) ? BigInt(value) : null;
  if (typeof value !== "string" || value.length > 96 || !/^-?(?:0|[1-9]\d*)$(?![\s\S])/.test(value)) return null;
  return BigInt(value);
}

/**
 * Converts the versioned Manager-v2 tagged-value envelope into a narrow Portal
 * record. Opaque record keys, relation metadata and non-allowlisted fields are
 * deliberately discarded at this boundary.
 */
export function managerPage(
  response: unknown,
  expectedRelation: string,
  allowedFields: readonly string[],
  context: ManagerReadContext = PAPER_CONTEXT,
): ManagerPage {
  const bff = object(response, `${context.errorPrefix}_CURRENT_SOURCE_ENVELOPE_INVALID`);
  if (bff.profile_id !== context.profileId || bff.source_environment !== context.mode) {
    throw contractError(`${context.errorPrefix}_PROFILE_CONTEXT_MISMATCH`);
  }
  const source = object(bff.source, `${context.errorPrefix}_MANAGER_ENVELOPE_INVALID`);
  if (source.profile_id !== context.profileId || source.authority !== "EXECUTION_CELL") {
    throw contractError(`${context.errorPrefix}_MANAGER_AUTHORITY_MISMATCH`);
  }
  if (source.availability !== "AVAILABLE") {
    throw contractError(`${context.errorPrefix}_MANAGER_RELATION_UNAVAILABLE`);
  }
  const data = object(source.data, `${context.errorPrefix}_MANAGER_DATA_INVALID`);
  const relation = object(data.relation, `${context.errorPrefix}_MANAGER_RELATION_INVALID`);
  if (relation.schema !== "public" || relation.relation !== expectedRelation) {
    throw contractError(`${context.errorPrefix}_MANAGER_RELATION_MISMATCH`);
  }
  if (!Array.isArray(data.items) || data.items.length > 200) {
    throw contractError(`${context.errorPrefix}_MANAGER_PAGE_INVALID`);
  }
  const allowed = new Set(allowedFields);
  const items = data.items.map((raw) => {
    const record = object(raw, `${context.errorPrefix}_MANAGER_RECORD_INVALID`);
    const recordRelation = object(record.relation, `${context.errorPrefix}_MANAGER_RECORD_RELATION_INVALID`);
    if (recordRelation.schema !== "public" || recordRelation.relation !== expectedRelation) {
      throw contractError(`${context.errorPrefix}_MANAGER_RECORD_RELATION_MISMATCH`);
    }
    const fields = object(record.fields, `${context.errorPrefix}_MANAGER_FIELDS_INVALID`);
    const output: Record<string, Scalar | readonly Scalar[]> = {};
    for (const [name, tagged] of Object.entries(fields)) {
      if (!allowed.has(name) || FORBIDDEN_FIELD.test(name)) continue;
      output[name] = taggedValue(tagged, context.errorPrefix);
    }
    if (Object.keys(output).length === 0) {
      throw contractError(`${context.errorPrefix}_MANAGER_RECORD_EMPTY_AFTER_NARROWING`);
    }
    if (
      "mode" in output &&
      typeof output.mode === "string" &&
      output.mode.toLowerCase() !== context.mode
    ) {
      throw contractError(`${context.errorPrefix}_CROSS_PROFILE_ROW_REJECTED`);
    }
    return output;
  });
  const nextCursor = data.next_cursor;
  if (nextCursor !== null && (typeof nextCursor !== "string" || nextCursor.length > 4096)) {
    throw contractError(`${context.errorPrefix}_MANAGER_CURSOR_INVALID`);
  }
  const previousCursor = data.previous_cursor;
  if (previousCursor !== undefined && previousCursor !== null &&
      (typeof previousCursor !== "string" || previousCursor.length > 4096)) {
    throw contractError(`${context.errorPrefix}_MANAGER_CURSOR_INVALID`);
  }
  const exactTotal = data.projected_total_items;
  if (exactTotal !== undefined && (!Number.isSafeInteger(exactTotal) || (exactTotal as number) < 0)) {
    throw contractError(`${context.errorPrefix}_MANAGER_TOTAL_INVALID`);
  }
  const filteredTotal = data.filtered_total_items;
  if (filteredTotal !== undefined && (!Number.isSafeInteger(filteredTotal) || (filteredTotal as number) < 0)) {
    throw contractError(`${context.errorPrefix}_MANAGER_TOTAL_INVALID`);
  }
  const aggregates = countAggregates(data.window_aggregates, context.errorPrefix);
  const scope = optionalScope(data.scope, context.errorPrefix);
  const freshness = typeof source.freshness === "string" && FRESHNESS.has(source.freshness)
    ? source.freshness as ManagerPage["freshness"]
    : "UNKNOWN";
  const declaredCompleteness = typeof source.completeness === "string" && COMPLETENESS.has(source.completeness)
    ? source.completeness as ManagerPage["completeness"]
    : "UNKNOWN";
  // `completeness` stays what the Edge declared: a drain aggregates it across
  // pages and the final cursor-less page is the one that closes a population.
  // The paging fact is carried separately in `provenance.partial`.
  const completeness = declaredCompleteness;
  const asOf = source.as_of;
  if (asOf !== undefined && asOf !== null && (typeof asOf !== "string" || asOf.length > 64 || Number.isNaN(Date.parse(asOf)))) {
    throw contractError(`${context.errorPrefix}_MANAGER_AS_OF_INVALID`);
  }
  const seal = source.catalogue_sha256;
  if (seal !== undefined && seal !== null && (typeof seal !== "string" || !CATALOGUE_SEAL.test(seal))) {
    throw contractError(`${context.errorPrefix}_MANAGER_CATALOGUE_SEAL_INVALID`);
  }
  const contractVersion = source.contract_version;
  if (contractVersion !== undefined && contractVersion !== null &&
      (typeof contractVersion !== "string" || contractVersion.length === 0 || contractVersion.length > 191)) {
    throw contractError(`${context.errorPrefix}_MANAGER_CONTRACT_VERSION_INVALID`);
  }
  const projection = optionalProjection(bff.projection, context.errorPrefix);
  return {
    asOf: typeof asOf === "string" ? asOf : null,
    freshness,
    completeness,
    items,
    nextCursor,
    previousCursor: typeof previousCursor === "string" ? previousCursor : null,
    exactTotal: typeof exactTotal === "number" ? exactTotal : null,
    filteredTotal: typeof filteredTotal === "number" ? filteredTotal : null,
    aggregates,
    scope,
    projection,
    provenance: {
      contractVersion: typeof contractVersion === "string" ? contractVersion : null,
      catalogueSha256: typeof seal === "string" ? seal : null,
      relation: expectedRelation,
      asOf: typeof asOf === "string" ? asOf : null,
      declaredCompleteness,
      hasMore: nextCursor !== null,
      partial: nextCursor !== null || declaredCompleteness !== "COMPLETE",
    },
  };
}

function optionalScope(value: unknown, errorPrefix: "N22" | "N23"): ManagerPage["scope"] {
  if (value === undefined || value === null) return null;
  const scope = object(value, `${errorPrefix}_MANAGER_SCOPE_INVALID`);
  if ((scope.state !== "EXACT" && scope.state !== "PARTIAL") ||
      (scope.reason_code !== null && typeof scope.reason_code !== "string")) {
    throw contractError(`${errorPrefix}_MANAGER_SCOPE_INVALID`);
  }
  return { state: scope.state, reasonCode: typeof scope.reason_code === "string" ? scope.reason_code : null };
}

function optionalProjection(
  value: unknown,
  errorPrefix: "N22" | "N23",
): ManagerPage["projection"] {
  if (value === undefined || value === null) return null;
  const item = object(value, `${errorPrefix}_PROJECTION_METADATA_INVALID`);
  if (
    typeof item.epoch !== "string" || item.epoch.length > 191 ||
    !Number.isSafeInteger(item.sequence) || (item.sequence as number) < 0 ||
    typeof item.payload_digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(item.payload_digest) ||
    typeof item.last_successful_refresh_at !== "string" || Number.isNaN(Date.parse(item.last_successful_refresh_at)) ||
    (item.source_cursor !== null && item.source_cursor !== undefined && typeof item.source_cursor !== "string")
  ) throw contractError(`${errorPrefix}_PROJECTION_METADATA_INVALID`);
  return {
    epoch: item.epoch,
    sequence: item.sequence as number,
    sourceCursor: typeof item.source_cursor === "string" ? item.source_cursor : null,
    payloadDigest: item.payload_digest,
    lastSuccessfulRefreshAt: item.last_successful_refresh_at,
  };
}

function countAggregates(value: unknown, errorPrefix: "N22" | "N23"): Record<string, Record<string, number>> | null {
  if (value === undefined || value === null) return null;
  const root = object(value, `${errorPrefix}_MANAGER_AGGREGATES_INVALID`);
  const output: Record<string, Record<string, number>> = {};
  for (const [dimension, rawCounts] of Object.entries(root)) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(dimension)) throw contractError(`${errorPrefix}_MANAGER_AGGREGATES_INVALID`);
    const counts = object(rawCounts, `${errorPrefix}_MANAGER_AGGREGATES_INVALID`);
    if (Object.keys(counts).length > 100) throw contractError(`${errorPrefix}_MANAGER_AGGREGATES_INVALID`);
    output[dimension] = Object.fromEntries(Object.entries(counts).map(([key, count]) => {
      if (key.length > 128 || !Number.isSafeInteger(count) || (count as number) < 0) {
        throw contractError(`${errorPrefix}_MANAGER_AGGREGATES_INVALID`);
      }
      return [key, count as number];
    }));
  }
  return output;
}

export type ManagerStructuredPrimitive = Scalar;
export type ManagerStructuredValue =
  | ManagerStructuredPrimitive
  | readonly ManagerStructuredValue[]
  | { readonly [key: string]: ManagerStructuredValue };

export interface ManagerDecodedObject {
  readonly value: Record<string, ManagerStructuredValue>;
  readonly withheldKeys: number;
}

const OBJECT_SECRET_KEY =
  /(?:^|_)(?:raw|secret|credential|password|token|dsn|cookie|auth|signature|apikey|api_key)(?:_|$)|^ok-access-|^x-mbx-apikey$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const OBJECT_MAX_DEPTH = 16;
const OBJECT_MAX_MEMBERS = 1_600;
const OBJECT_MAX_KEY_BYTES = 512;
const OBJECT_MAX_TEXT_BYTES = 1_048_576;
const OBJECT_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

function decodeStructuredValue(
  encoded: unknown,
  errorPrefix: "N22" | "N23",
  depth: number,
  counter: { withheldKeys: number },
): ManagerStructuredValue {
  if (depth > OBJECT_MAX_DEPTH) {
    throw contractError(`${errorPrefix}_MANAGER_OBJECT_DEPTH_EXCEEDED`);
  }
  const tagged = object(encoded, `${errorPrefix}_MANAGER_TAGGED_VALUE_INVALID`);
  const kind = tagged.kind;
  const item = tagged.value;
  if (kind === "NULL" && (item === null || item === undefined)) return null;
  if (kind === "BOOLEAN" && typeof item === "boolean") return item;
  if (kind === "INTEGER") {
    if (typeof item === "number" && managerIntegerOrder(item) !== null) return item;
    if (typeof item === "string" && managerIntegerOrder(item) !== null) return item;
    throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
  }
  if (kind === "DECIMAL") {
    if (
      typeof item === "string" &&
      Buffer.byteLength(item, "utf8") <= 256 &&
      OBJECT_DECIMAL_RE.test(item)
    ) {
      return item;
    }
    throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
  }
  if (kind === "TEXT") {
    if (
      typeof item === "string" &&
      item.length >= 1 &&
      Buffer.byteLength(item, "utf8") <= OBJECT_MAX_TEXT_BYTES &&
      !CONTROL_CHAR_RE.test(item)
    ) {
      return item;
    }
    throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
  }
  if (kind === "TIMESTAMP") {
    if (
      typeof item === "string" &&
      item.length <= 64 &&
      !CONTROL_CHAR_RE.test(item) &&
      Number.isFinite(Date.parse(item))
    ) {
      return item;
    }
    throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
  }
  if (kind === "ARRAY") {
    if (!Array.isArray(item) || item.length > OBJECT_MAX_MEMBERS) {
      throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
    }
    return item.map((entry) => decodeStructuredValue(entry, errorPrefix, depth + 1, counter));
  }
  if (kind === "OBJECT") {
    const members = object(item, `${errorPrefix}_MANAGER_TAGGED_VALUE_INVALID`);
    const entries = Object.entries(members);
    if (entries.length > OBJECT_MAX_MEMBERS) {
      throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
    }
    const decoded: Record<string, ManagerStructuredValue> = Object.create(null);
    for (const [key, nested] of entries) {
      if (key.length < 1 || Buffer.byteLength(key, "utf8") > OBJECT_MAX_KEY_BYTES || CONTROL_CHAR_RE.test(key)) {
        throw contractError(`${errorPrefix}_MANAGER_TAGGED_VALUE_INVALID`);
      }
      if (OBJECT_SECRET_KEY.test(key)) {
        counter.withheldKeys += 1;
        continue;
      }
      decoded[key] = decodeStructuredValue(nested, errorPrefix, depth + 1, counter);
    }
    return decoded;
  }
  throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
}

/**
 * Decodes a tagged `OBJECT` column (e.g., `orders.raw_request`, `orders.raw_response`,
 * `fills.raw`, `*.metadata`) with Edge-compatible bounds: depth <= 16, members <= 1,600,
 * non-empty sanitized keys/TEXT strings, nested `NULL` values preserving their keys,
 * and recursive secret-key scrubbing that increments `withheldKeys`.
 */
export function decodeTaggedManagerObject(
  value: unknown,
  errorPrefix: "N22" | "N23" = "N22",
): ManagerDecodedObject {
  const tagged = object(value, `${errorPrefix}_MANAGER_TAGGED_VALUE_INVALID`);
  if (tagged.kind !== "OBJECT") {
    throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
  }
  const counter = { withheldKeys: 0 };
  const decoded = decodeStructuredValue(tagged, errorPrefix, 0, counter);
  return {
    value: decoded as Record<string, ManagerStructuredValue>,
    withheldKeys: counter.withheldKeys,
  };
}

function taggedValue(value: unknown, errorPrefix: "N22" | "N23"): Scalar | readonly Scalar[] {
  const tagged = object(value, `${errorPrefix}_MANAGER_TAGGED_VALUE_INVALID`);
  const kind = tagged.kind;
  const item = tagged.value;
  if (kind === "NULL" && item === null) return null;
  if (kind === "BOOLEAN" && typeof item === "boolean") return item;
  if (kind === "INTEGER" && typeof item === "number" && managerIntegerOrder(item) !== null) return item;
  // EDS-11R's safe named BFF preserves potentially-large database integers
  // as decimal strings.  Do not coerce them through JavaScript Number merely
  // to satisfy an older Manager-page composer.
  if (kind === "INTEGER" && typeof item === "string" && managerIntegerOrder(item) !== null) return item;
  if (kind === "DECIMAL" && typeof item === "string" && /^-?\d+(?:\.\d+)?$/.test(item)) return item;
  if ((kind === "TEXT" || kind === "TIMESTAMP") && typeof item === "string") return item;
  if (kind === "ARRAY" && Array.isArray(item) && item.length <= 100) {
    if (item.every((entry) => entry === null || ["string", "number", "boolean"].includes(typeof entry))) {
      return item as Scalar[];
    }
  }
  // Manager OBJECT values can contain source-specific JSON. N22 does not
  // expose them until a dedicated product contract explicitly models them.
  throw contractError(`${errorPrefix}_MANAGER_VALUE_KIND_NOT_ACCEPTED`);
}

function object(value: unknown, code: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw contractError(code);
  return value as Record<string, unknown>;
}

function contractError(code: string): CurrentSourceProxyError {
  return new CurrentSourceProxyError(code, 502, {
    availability: "UNAVAILABLE",
    reason_code: "SOURCE_CONTRACT_REJECTED",
    retryable: false,
  });
}
