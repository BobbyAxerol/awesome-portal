/** Bounded diagnostics from the published schema, never Zod messages or model values. */
import type { z } from "zod";

import { zodToJsonSchema, type JsonSchema } from "../provider/materialize/json-schema";

const GENERIC = "Tool arguments failed validation; nothing was dispatched.";
const SUFFIX = "Correct arguments using the declared schema. Nothing was dispatched.";
const schemas = new WeakMap<z.ZodTypeAny, JsonSchema | null>();
const object = (value: unknown): value is JsonSchema => value !== null && typeof value === "object" && !Array.isArray(value);

function alternatives(nodes: JsonSchema[]): JsonSchema[] {
  const out: JsonSchema[] = [], queue = [...nodes];
  // Public schemas are finite, but diagnostics should never become unbounded work.
  for (let i = 0; i < queue.length && i < 64; i++) {
    const node = queue[i];
    out.push(node);
    for (const key of ["anyOf", "oneOf", "allOf"]) {
      const branches = node[key];
      if (Array.isArray(branches)) queue.push(...branches.filter(object).slice(0, 16));
    }
  }
  return out;
}

function locate(schema: JsonSchema, path: (string | number)[]): { path: string; nodes: JsonSchema[]; optional: boolean } {
  let nodes = [schema], label = "arguments", optional = false;
  for (const segment of path.slice(0, 8)) {
    const parents = alternatives(nodes), next: JsonSchema[] = [];
    optional = false;
    if (typeof segment === "number") {
      for (const parent of parents) if (object(parent.items)) next.push(parent.items);
      if (!next.length) break;
      // Array indices are never needed to reveal a submitted value.
      label += Number.isSafeInteger(segment) && segment >= 0 && segment <= 10_000 ? `[${segment}]` : "[]";
    } else {
      for (const parent of parents) {
        if (!object(parent.properties) || !Object.hasOwn(parent.properties, segment)) continue;
        const child = parent.properties[segment];
        if (object(child)) next.push(child);
        if (!Array.isArray(parent.required) || !parent.required.includes(segment)) optional = true;
      }
      if (next.length && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(segment)) label += `.${segment}`;
      else {
        // Record keys and unknown properties come from model input, not the schema.
        // Do not echo them even when they look like ordinary identifiers.
        return { path: label, nodes: [], optional: false };
      }
    }
    nodes = next;
  }
  return { path: label, nodes: alternatives(nodes), optional };
}

/** Same failure code/outcome and permission checks; feedback cannot repair or execute arguments. */
export function toolValidationFeedback(schema: z.ZodTypeAny, error: z.ZodError): string {
  let published = schemas.get(schema);
  if (published === undefined) {
    try { published = zodToJsonSchema(schema).schema; } catch { published = null; }
    schemas.set(schema, published);
  }
  if (!published) return GENERIC;
  const details: string[] = [];
  for (const issue of error.issues.slice(0, 4)) {
    const at = locate(published, issue.path);
    let reason = "must match the declared schema";
    if (issue.code === "unrecognized_keys") reason = "remove undeclared fields";
    else if (issue.code === "invalid_type") {
      const types = [...new Set(at.nodes.map(node => node.type).filter((type): type is string => typeof type === "string"
        && ["string", "number", "integer", "object", "array", "boolean", "null"].includes(type)))];
      if (types.length) reason = `expected ${types.join(" or ")}${at.optional && !types.includes("null") ? "; omit this optional field if unused" : ""}`;
    } else if (issue.code === "invalid_enum_value" || issue.code === "invalid_literal") reason = "choose a value allowed by the schema";
    else if (issue.code === "too_big" || issue.code === "too_small") reason = "outside declared bounds";
    const detail = `${at.path}: ${reason}`;
    if (!details.includes(detail)) details.push(detail);
  }
  const prefix = "Tool arguments failed validation. ";
  // Whole diagnostics only: never cut an identifier in half or displace the no-effect statement.
  let body = "";
  for (const detail of details) {
    if (prefix.length + body.length + detail.length + 3 + SUFFIX.length > 500) break;
    body += `${detail}. `;
  }
  return body ? prefix + body + SUFFIX : GENERIC;
}
