/**
 * A3-C item 2 (A3 §8.3, C4, DX-375, QE-T093) · the consumer side of a
 * Research producer payload: layered validation instead of one strict parse
 * that blanks the whole read on the first additive field.
 *
 * Layers, in this order:
 * 1. Envelope and critical fields (`critical`): schema / release identity,
 *    authority, run id against the run asked for (provenance), revision,
 *    readiness. A breaking version, a provenance mismatch, an unknown
 *    critical state or a malformed critical key is a typed refusal; nothing
 *    is read.
 * 2. Unknown keys: removed before the strict parse, guided by the producer's
 *    own strict schema (no `.passthrough()`, no `any`). Each one is kept in a
 *    bounded quarantine with its path and recorded as coverage drift; it is
 *    never part of `data`, so it never reaches a tool result or a prompt as a
 *    fact the consumer understood.
 * 3. Known fields: the producer's strict schema verbatim (types, units,
 *    decimal strings, cross-field refinements). A failure inside an optional
 *    component (`quarantineOptional`) removes that component, which every
 *    consumer already renders as its typed absence, and is recorded as
 *    drift; a failure anywhere else (a required field, a critical one, a
 *    wrong type, a new enum value of a known required field) is a refusal.
 *
 * Coverage drift is counted per operation and path in process
 * (`producerDrift()`); the paths are field names, never values.
 *
 * What it never does: coerce a type (a number where a decimal string is
 * published is refused), map an unknown state to a known one, fill a default,
 * or read a quarantined value.
 */

import { z } from "zod";

export type ProducerRefusalCode =
  | "PRODUCER_NOT_AN_OBJECT"
  | "PRODUCER_BREAKING_VERSION"
  | "PRODUCER_PROVENANCE_MISMATCH"
  | "PRODUCER_UNKNOWN_CRITICAL_STATE"
  | "PRODUCER_CRITICAL_FIELD_INVALID";

export interface ProducerDrift {
  path: string;
  kind: "UNKNOWN_FIELD" | "QUARANTINED_COMPONENT";
  /** The zod issue code that quarantined a component; null for an unknown field. */
  issue: string | null;
}

export interface ProducerQuarantine {
  path: string;
  value: unknown;
}

export type ProducerCompatResult<T> =
  | { ok: true; data: T; drift: ProducerDrift[]; quarantine: ProducerQuarantine[] }
  | { ok: false; code: ProducerRefusalCode; path: string };

export interface ProducerCompatOptions {
  /** The operation the payload answers (drift is counted per operation). */
  operationId: string;
  /** Envelope / critical fields: key → schema (the producer's own field schemas). Missing or invalid → refusal. */
  critical: Readonly<Record<string, z.ZodTypeAny>>;
  /** Keys whose failure is a breaking version rather than an invalid field. */
  versionKeys?: readonly string[];
  /** The run the read asked for; `run_id` must equal it. */
  expectedRunId?: string;
  /** Remove an optional component that fails validation (its typed absence) instead of refusing the payload. */
  quarantineOptional: boolean;
}

/** Bounds: quarantined values per payload and drift paths kept per operation. */
export const PRODUCER_COMPAT_LIMITS = Object.freeze({ quarantinePerPayload: 32, quarantineValueChars: 2_000, driftPathsPerOperation: 256, passes: 16 });

const driftLog = new Map<string, Map<string, { kind: ProducerDrift["kind"]; count: number }>>();

/** The coverage drift seen in this process: operation → path → kind and count (paths only). */
export function producerDrift(): Record<string, Record<string, { kind: ProducerDrift["kind"]; count: number }>> {
  return Object.fromEntries([...driftLog].map(([operation, paths]) => [operation, Object.fromEntries([...paths].map(([path, row]) => [path, { ...row }]))]));
}

/** Test seam: forget the drift counted so far. */
export function resetProducerDrift(): void {
  driftLog.clear();
}

function recordDrift(operationId: string, drift: readonly ProducerDrift[]): void {
  if (drift.length === 0) return;
  const paths = driftLog.get(operationId) ?? new Map();
  for (const row of drift) {
    const known = paths.get(row.path);
    if (known) known.count += 1;
    else if (paths.size < PRODUCER_COMPAT_LIMITS.driftPathsPerOperation) paths.set(row.path, { kind: row.kind, count: 1 });
  }
  driftLog.set(operationId, paths);
}

type AnyDef = { typeName?: string; innerType?: z.ZodTypeAny; schema?: z.ZodTypeAny; type?: z.ZodTypeAny; valueType?: z.ZodTypeAny; getter?: () => z.ZodTypeAny };

/** The schema under optional / nullable / default / effects / lazy wrappers. */
function unwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  let current = schema;
  for (let depth = 0; depth < 16; depth += 1) {
    const def = current._def as AnyDef;
    if (def.typeName === "ZodOptional" || def.typeName === "ZodNullable" || def.typeName === "ZodDefault" || def.typeName === "ZodReadonly") current = def.innerType!;
    else if (def.typeName === "ZodEffects") current = def.schema!;
    else if (def.typeName === "ZodLazy") current = def.getter!();
    else if (def.typeName === "ZodBranded") current = def.type!;
    else return current;
  }
  return current;
}

function isOptional(schema: z.ZodTypeAny): boolean {
  let current = schema;
  for (let depth = 0; depth < 16; depth += 1) {
    const def = current._def as AnyDef;
    if (def.typeName === "ZodOptional") return true;
    if (def.typeName === "ZodNullable" || def.typeName === "ZodDefault" || def.typeName === "ZodReadonly") current = def.innerType!;
    else if (def.typeName === "ZodEffects") current = def.schema!;
    else return false;
  }
  return false;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A copy of `value` without the keys `schema` does not declare, with each removed key in `out`. Unions are left as they
 * are (no option is guessed); an unknown key inside one then fails the strict parse like any invalid field.
 */
function pruned(schema: z.ZodTypeAny, value: unknown, path: string, out: ProducerQuarantine[]): unknown {
  const inner = unwrap(schema);
  const def = inner._def as AnyDef;
  if (def.typeName === "ZodObject" && isRecord(value)) {
    const shape = (inner as z.AnyZodObject).shape as Record<string, z.ZodTypeAny>;
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const child = path === "$" ? `$.${key}` : `${path}.${key}`;
      if (!(key in shape)) out.push({ path: child, value: item });
      else copy[key] = pruned(shape[key]!, item, child, out);
    }
    return copy;
  }
  if (def.typeName === "ZodArray" && Array.isArray(value)) {
    const element = (inner as z.ZodArray<z.ZodTypeAny>).element;
    return value.map((item, index) => pruned(element, item, `${path}[${index}]`, out));
  }
  if (def.typeName === "ZodRecord" && isRecord(value)) {
    const valueType = def.valueType!;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pruned(valueType, item, `${path}.${key}`, out)]));
  }
  return value;
}

/** The outermost optional object property on an issue path (as a key path from the root), or null when none is. */
function optionalComponent(root: z.ZodTypeAny, issuePath: readonly (string | number)[]): (string | number)[] | null {
  let schema = root;
  for (let index = 0; index < issuePath.length; index += 1) {
    const key = issuePath[index]!;
    const inner = unwrap(schema);
    const def = inner._def as AnyDef;
    if (def.typeName === "ZodObject" && typeof key === "string") {
      const child = ((inner as z.AnyZodObject).shape as Record<string, z.ZodTypeAny>)[key];
      if (!child) return null;
      if (isOptional(child)) return issuePath.slice(0, index + 1) as (string | number)[];
      schema = child;
    } else if (def.typeName === "ZodArray" && typeof key === "number") {
      schema = (inner as z.ZodArray<z.ZodTypeAny>).element;
    } else if (def.typeName === "ZodRecord") {
      schema = def.valueType!;
    } else {
      return null;
    }
  }
  return null;
}

const dotted = (path: readonly (string | number)[]) => path.reduce<string>((text, key) => (typeof key === "number" ? `${text}[${key}]` : `${text}.${key}`), "$");

function removeAt(value: unknown, path: readonly (string | number)[]): unknown {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  if (Array.isArray(value) && typeof head === "number") return value.map((item, index) => (index === head ? removeAt(item, rest) : item));
  if (!isRecord(value) || typeof head !== "string") return value;
  if (rest.length === 0) {
    const { [head]: _gone, ...kept } = value;
    return kept;
  }
  return { ...value, [head]: removeAt(value[head], rest) };
}

function bounded(value: unknown): unknown {
  try {
    const text = JSON.stringify(value);
    return text !== undefined && text.length > PRODUCER_COMPAT_LIMITS.quarantineValueChars ? { truncated_json_chars: text.length } : value;
  } catch {
    return { unserializable: true };
  }
}

/** Layered read of one producer payload against the producer's strict schema (see the file header). */
export function readProducerPayload<S extends z.ZodTypeAny>(schema: S, raw: unknown, options: ProducerCompatOptions): ProducerCompatResult<z.infer<S>> {
  const refuse = (code: ProducerRefusalCode, path: string): ProducerCompatResult<z.infer<S>> => ({ ok: false, code, path });
  if (!isRecord(raw)) return refuse("PRODUCER_NOT_AN_OBJECT", "$");

  // 1. Envelope and critical fields.
  const versionKeys = new Set(options.versionKeys ?? []);
  for (const [key, fieldSchema] of Object.entries(options.critical)) {
    const parsed = fieldSchema.safeParse(raw[key]);
    if (parsed.success) continue;
    if (versionKeys.has(key)) return refuse("PRODUCER_BREAKING_VERSION", `$.${key}`);
    const enumIssue = parsed.error.issues.some((issue) => issue.code === "invalid_enum_value" || issue.code === "invalid_literal");
    return refuse(enumIssue && raw[key] !== undefined && typeof raw[key] === "string" ? "PRODUCER_UNKNOWN_CRITICAL_STATE" : "PRODUCER_CRITICAL_FIELD_INVALID", `$.${key}`);
  }
  if (options.expectedRunId !== undefined && raw.run_id !== options.expectedRunId) return refuse("PRODUCER_PROVENANCE_MISMATCH", "$.run_id");

  // 2. Unknown keys out, into the quarantine.
  const quarantined: ProducerQuarantine[] = [];
  let candidate = pruned(schema, raw, "$", quarantined);
  const drift: ProducerDrift[] = quarantined.map((row) => ({ path: row.path, kind: "UNKNOWN_FIELD", issue: null }));

  // 3. Known fields, strict; an optional component that fails is removed (its typed absence) when allowed.
  for (let pass = 0; pass < PRODUCER_COMPAT_LIMITS.passes; pass += 1) {
    const parsed = schema.safeParse(candidate);
    if (parsed.success) {
      recordDrift(options.operationId, drift);
      const quarantine = quarantined.slice(0, PRODUCER_COMPAT_LIMITS.quarantinePerPayload).map((row) => ({ path: row.path, value: bounded(row.value) }));
      return { ok: true, data: parsed.data, drift, quarantine };
    }
    const components = new Map<string, { path: (string | number)[]; issue: string }>();
    for (const issue of parsed.error.issues) {
      const component = options.quarantineOptional ? optionalComponent(schema, issue.path) : null;
      if (component === null || (component.length === 1 && typeof component[0] === "string" && component[0] in options.critical)) {
        const enumIssue = issue.code === "invalid_enum_value" || issue.code === "invalid_literal";
        return refuse(enumIssue ? "PRODUCER_UNKNOWN_CRITICAL_STATE" : "PRODUCER_CRITICAL_FIELD_INVALID", dotted(issue.path));
      }
      components.set(dotted(component), { path: component, issue: issue.code });
    }
    for (const [path, { path: keys, issue }] of components) {
      candidate = removeAt(candidate, keys);
      drift.push({ path, kind: "QUARANTINED_COMPONENT", issue });
    }
  }
  return refuse("PRODUCER_CRITICAL_FIELD_INVALID", "$");
}

/** A3-C item 2 (C4): the producer payload was refused by the consumer's layered read; the code says which layer, never a value. */
export function producerRefusedMessage(absence: { code: string; detail: string } | null | undefined): string | null {
  return absence && absence.code.startsWith("PRODUCER_")
    ? `This research read is unavailable: this build does not read the producer's answer (${absence.code}; ${absence.detail}) and nothing was read. Retrying will not help until the producer and this build agree.`
    : null;
}
