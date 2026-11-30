/**
 * S8-B2 · the materialized tool list (DX-244, DX-245): one entry per tool of
 * an attempt's recorded subset, in recorded order, with the catalog's
 * `request_summary` as description, its effect class, the egress class of
 * its output (`egress-classes.ts`) and the JSON Schema of its arguments.
 *
 * Schemas are converted once per process from the catalog's zod schemas
 * (the catalog is frozen at module load). What this never does: offer a
 * tool outside the catalog, give a tool without an egress class a default
 * class, or let the JSON Schema decide a call (the gateway's zod check and
 * subset check stay the authority).
 */

import { AI_NATIVE_TOOL_CATALOG, type ToolDefinition } from "../../gateway/policy";
import type { AiNativeEffectClass, AiNativeEgressClass } from "../../session.contract";
import { toolEgressClass } from "../egress-classes";
import type { AiNativeMaterializedTool } from "../materializer.contract";
import { type JsonSchema, type JsonSchemaNotes, zodToJsonSchema } from "./json-schema";

export interface ConvertedTool {
  tool: AiNativeMaterializedTool;
  notes: JsonSchemaNotes;
}

const converted = new Map<string, ConvertedTool>();

function convertTool(definition: ToolDefinition): ConvertedTool {
  const dataClass: AiNativeEgressClass | null = toolEgressClass(definition.name);
  if (dataClass === null) throw new Error(`tool ${definition.name} has no egress class`);
  const { schema, notes } = zodToJsonSchema(definition.arguments);
  return {
    tool: {
      name: definition.name,
      description: definition.request_summary,
      effect_class: definition.effect_class as AiNativeEffectClass,
      data_class: dataClass,
      arguments_json_schema: schema,
    },
    notes,
  };
}

/** The converted entry of one catalog tool, or null for a name the catalog does not know. */
export function catalogTool(name: string): ConvertedTool | null {
  const cached = converted.get(name);
  if (cached) return cached;
  const definition = AI_NATIVE_TOOL_CATALOG.find((entry) => entry.name === name);
  if (!definition) return null;
  const entry = convertTool(definition);
  converted.set(name, entry);
  return entry;
}

/** Every catalog tool converted, catalog order (tests and Bobby's review read it). */
export function catalogToolSchemas(): ConvertedTool[] {
  return AI_NATIVE_TOOL_CATALOG.map((definition) => catalogTool(definition.name) as ConvertedTool);
}

/** A deep copy, so a caller can never mutate the cached schema. */
export function copyTool(tool: AiNativeMaterializedTool): AiNativeMaterializedTool {
  return { ...tool, arguments_json_schema: structuredClone(tool.arguments_json_schema) as JsonSchema };
}
