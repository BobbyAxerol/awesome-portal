/**
 * S8-B2 · zod v3 → JSON Schema 2020-12 for tool arguments (DX-245, Q-10).
 *
 * A small in-house converter for the node kinds the tool catalog uses:
 * strict / strip objects (`additionalProperties: false` when strict),
 * strings with min / max / length / regex, numbers and integers with
 * bounds, booleans, enums, literals, arrays with bounds, optional, nullable,
 * default, union, discriminated union and records of string keys. zod 3.25's
 * own `toJSONSchema` accepts v4 schemas only and no dependency may be added.
 *
 * Refinements (`refine` / `superRefine`) and `trim` cannot be expressed in
 * JSON Schema: the converter keeps the structural schema and records the
 * path in `notes`, so the JSON Schema is never stricter than zod (a value
 * it rejects, zod rejects too) and the gateway's zod check stays the
 * authority before anything runs.
 *
 * What it never does: guess a node it does not know (it throws
 * `UNSUPPORTED_ZOD_NODE` with the path), accept a transform or a preprocess
 * (the input shape would differ from the schema), emit a custom keyword, or
 * read anything but the schema object.
 */

import { z } from "zod";

export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

export type JsonSchema = Record<string, unknown>;

/** A node kind or check the converter does not express. */
export class UnsupportedZodNodeError extends Error {
  readonly code = "UNSUPPORTED_ZOD_NODE" as const;

  constructor(readonly path: string, readonly node: string) {
    super(`UNSUPPORTED_ZOD_NODE ${node} at ${path}`);
  }
}

/** What JSON Schema cannot carry and zod still checks (path → kind). */
export interface JsonSchemaNotes {
  refinements: string[];
  transforms_ignored: string[];
}

interface Walk {
  path: string;
  notes: JsonSchemaNotes;
}

type AnyDef = { typeName?: string } & Record<string, unknown>;

const defOf = (schema: z.ZodTypeAny): AnyDef => (schema as unknown as { _def: AnyDef })._def;
const at = (walk: Walk, segment: string): Walk => ({ path: `${walk.path}${segment}`, notes: walk.notes });

/** True when the node accepts `undefined` (an optional object key), decided structurally (no parse, no refinement run). */
export function acceptsUndefined(schema: z.ZodTypeAny): boolean {
  const def = defOf(schema);
  switch (def.typeName) {
    case z.ZodFirstPartyTypeKind.ZodOptional:
    case z.ZodFirstPartyTypeKind.ZodDefault:
    case z.ZodFirstPartyTypeKind.ZodUndefined:
      return true;
    case z.ZodFirstPartyTypeKind.ZodNullable:
      return acceptsUndefined(def.innerType as z.ZodTypeAny);
    case z.ZodFirstPartyTypeKind.ZodEffects:
      return acceptsUndefined(def.schema as z.ZodTypeAny);
    case z.ZodFirstPartyTypeKind.ZodBranded:
      return acceptsUndefined(def.type as z.ZodTypeAny);
    case z.ZodFirstPartyTypeKind.ZodReadonly:
      return acceptsUndefined(def.innerType as z.ZodTypeAny);
    case z.ZodFirstPartyTypeKind.ZodUnion:
      return (def.options as z.ZodTypeAny[]).some((option) => acceptsUndefined(option));
    default:
      return false;
  }
}

function stringSchema(def: AnyDef, walk: Walk): JsonSchema {
  const out: JsonSchema = { type: "string" };
  for (const check of def.checks as Array<{ kind: string; value?: number; regex?: RegExp }>) {
    switch (check.kind) {
      case "min":
        out.minLength = Math.max(Number(out.minLength ?? 0), check.value as number);
        break;
      case "max":
        out.maxLength = out.maxLength === undefined ? check.value : Math.min(Number(out.maxLength), check.value as number);
        break;
      case "length":
        out.minLength = check.value;
        out.maxLength = check.value;
        break;
      case "regex": {
        const regex = check.regex as RegExp;
        if (regex.flags !== "" && regex.flags !== "u") throw new UnsupportedZodNodeError(walk.path, `ZodString.regex/${regex.flags}`);
        if (out.pattern !== undefined) throw new UnsupportedZodNodeError(walk.path, "ZodString.regex×2");
        out.pattern = regex.source;
        break;
      }
      case "trim":
        // zod trims before the length checks; JSON Schema measures the raw text (never stricter for inputs without edge spaces).
        walk.notes.transforms_ignored.push(`${walk.path}:trim`);
        break;
      default:
        throw new UnsupportedZodNodeError(walk.path, `ZodString.${check.kind}`);
    }
  }
  return out;
}

function numberSchema(def: AnyDef, walk: Walk): JsonSchema {
  const out: JsonSchema = { type: "number" };
  for (const check of def.checks as Array<{ kind: string; value?: number; inclusive?: boolean }>) {
    switch (check.kind) {
      case "int":
        out.type = "integer";
        break;
      case "min":
        if (check.inclusive) out.minimum = check.value;
        else out.exclusiveMinimum = check.value;
        break;
      case "max":
        if (check.inclusive) out.maximum = check.value;
        else out.exclusiveMaximum = check.value;
        break;
      case "multipleOf":
        out.multipleOf = check.value;
        break;
      case "finite":
        break;
      default:
        throw new UnsupportedZodNodeError(walk.path, `ZodNumber.${check.kind}`);
    }
  }
  return out;
}

function literalSchema(value: unknown, walk: Walk): JsonSchema {
  if (value === null) return { type: "null" };
  switch (typeof value) {
    case "string":
      return { type: "string", const: value };
    case "number":
      return { type: Number.isInteger(value) ? "integer" : "number", const: value };
    case "boolean":
      return { type: "boolean", const: value };
    default:
      throw new UnsupportedZodNodeError(walk.path, `ZodLiteral.${typeof value}`);
  }
}

function objectSchema(schema: z.ZodTypeAny, def: AnyDef, walk: Walk): JsonSchema {
  const shape = (schema as unknown as z.AnyZodObject).shape as Record<string, z.ZodTypeAny>;
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(shape)) {
    properties[key] = convert(value, at(walk, `.${key}`));
    if (!acceptsUndefined(value)) required.push(key);
  }
  const out: JsonSchema = { type: "object", properties };
  if (required.length > 0) out.required = required;
  const catchall = def.catchall as z.ZodTypeAny;
  if (defOf(catchall).typeName !== z.ZodFirstPartyTypeKind.ZodNever) {
    out.additionalProperties = convert(catchall, at(walk, ".*"));
  } else if (def.unknownKeys === "strict") {
    out.additionalProperties = false;
  } else if (def.unknownKeys !== "strip" && def.unknownKeys !== "passthrough") {
    throw new UnsupportedZodNodeError(walk.path, `ZodObject.${String(def.unknownKeys)}`);
  }
  // strip / passthrough: zod accepts (and drops or keeps) unknown keys, so the JSON Schema leaves them open.
  return out;
}

function recordSchema(def: AnyDef, walk: Walk): JsonSchema {
  const keyType = def.keyType as z.ZodTypeAny;
  if (defOf(keyType).typeName !== z.ZodFirstPartyTypeKind.ZodString) throw new UnsupportedZodNodeError(walk.path, "ZodRecord.key");
  const key = stringSchema(defOf(keyType), at(walk, "{key}"));
  const out: JsonSchema = { type: "object", additionalProperties: convert(def.valueType as z.ZodTypeAny, at(walk, "{value}")) };
  const { type: _type, ...names } = key;
  if (Object.keys(names).length > 0) out.propertyNames = names;
  return out;
}

function convert(schema: z.ZodTypeAny, walk: Walk): JsonSchema {
  const converted = convertNode(schema, walk);
  return typeof schema.description === "string"
    ? { ...converted, description: schema.description }
    : converted;
}

function convertNode(schema: z.ZodTypeAny, walk: Walk): JsonSchema {
  const def = defOf(schema);
  switch (def.typeName) {
    case z.ZodFirstPartyTypeKind.ZodString:
      return stringSchema(def, walk);
    case z.ZodFirstPartyTypeKind.ZodNumber:
      return numberSchema(def, walk);
    case z.ZodFirstPartyTypeKind.ZodBoolean:
      return { type: "boolean" };
    case z.ZodFirstPartyTypeKind.ZodNull:
      return { type: "null" };
    case z.ZodFirstPartyTypeKind.ZodEnum:
      return { type: "string", enum: [...(def.values as string[])] };
    case z.ZodFirstPartyTypeKind.ZodLiteral:
      return literalSchema(def.value, walk);
    case z.ZodFirstPartyTypeKind.ZodArray: {
      const out: JsonSchema = { type: "array", items: convert(def.type as z.ZodTypeAny, at(walk, "[]")) };
      const exact = def.exactLength as { value: number } | null;
      const min = def.minLength as { value: number } | null;
      const max = def.maxLength as { value: number } | null;
      if (exact) {
        out.minItems = exact.value;
        out.maxItems = exact.value;
      }
      if (min) out.minItems = Math.max(Number(out.minItems ?? 0), min.value);
      if (max) out.maxItems = out.maxItems === undefined ? max.value : Math.min(Number(out.maxItems), max.value);
      return out;
    }
    case z.ZodFirstPartyTypeKind.ZodObject:
      return objectSchema(schema, def, walk);
    case z.ZodFirstPartyTypeKind.ZodRecord:
      return recordSchema(def, walk);
    case z.ZodFirstPartyTypeKind.ZodOptional:
      // The key leaves `required`; the value keeps its own schema (`undefined` is not a JSON value).
      return convert(def.innerType as z.ZodTypeAny, walk);
    case z.ZodFirstPartyTypeKind.ZodDefault:
      return convert(def.innerType as z.ZodTypeAny, walk);
    case z.ZodFirstPartyTypeKind.ZodNullable:
      return { anyOf: [convert(def.innerType as z.ZodTypeAny, walk), { type: "null" }] };
    case z.ZodFirstPartyTypeKind.ZodUnion:
      return { anyOf: (def.options as z.ZodTypeAny[]).map((option, index) => convert(option, at(walk, `|${index}`))) };
    case z.ZodFirstPartyTypeKind.ZodDiscriminatedUnion:
      return { anyOf: [...(def.options as z.ZodTypeAny[])].map((option, index) => convert(option, at(walk, `|${index}`))) };
    case z.ZodFirstPartyTypeKind.ZodBranded:
      return convert(def.type as z.ZodTypeAny, walk);
    case z.ZodFirstPartyTypeKind.ZodReadonly:
      return convert(def.innerType as z.ZodTypeAny, walk);
    case z.ZodFirstPartyTypeKind.ZodEffects: {
      const effect = def.effect as { type: string };
      if (effect.type !== "refinement") throw new UnsupportedZodNodeError(walk.path, `ZodEffects.${effect.type}`);
      walk.notes.refinements.push(walk.path);
      return convert(def.schema as z.ZodTypeAny, walk);
    }
    default:
      throw new UnsupportedZodNodeError(walk.path, String(def.typeName));
  }
}

/** The JSON Schema 2020-12 document of one zod schema, with the notes of what only zod checks. */
export function zodToJsonSchema(schema: z.ZodTypeAny): { schema: JsonSchema; notes: JsonSchemaNotes } {
  const notes: JsonSchemaNotes = { refinements: [], transforms_ignored: [] };
  const body = convert(schema, { path: "$", notes });
  return { schema: { $schema: JSON_SCHEMA_DIALECT, ...body }, notes };
}
