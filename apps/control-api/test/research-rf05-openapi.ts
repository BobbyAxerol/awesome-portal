/** RF-05 test helper: validate a value against one named OpenAPI component schema. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import { expect } from "vitest";

const root = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");

interface CachedDocument {
  ajv: Ajv2020;
  validators: Map<string, ValidateFunction>;
}

const compiledByDocument = new Map<string, CachedDocument>();

function cachedDocument(document: string): CachedDocument {
  const filePath = resolve(root, "openapi", document);
  let entry = compiledByDocument.get(filePath);
  if (!entry) {
    const schemas = JSON.parse(readFileSync(filePath, "utf8")).components.schemas;
    const ajv = new Ajv2020({ strict: false, allErrors: true, allowUnionTypes: true, unicodeRegExp: false });
    const defs = JSON.parse(JSON.stringify(schemas).replaceAll("#/components/schemas/", "#/$defs/"));
    ajv.addSchema({ $id: "doc", $defs: defs });
    entry = { ajv, validators: new Map() };
    compiledByDocument.set(filePath, entry);
  }
  return entry;
}

export function openApiValidator(document: string, component: string) {
  const entry = cachedDocument(document);
  let validate = entry.validators.get(component);
  if (!validate) {
    validate = entry.ajv.compile({ $ref: `doc#/$defs/${component}` });
    entry.validators.set(component, validate);
  }
  return {
    assert(value: unknown) {
      expect(validate(value), `${component}: ${JSON.stringify(validate.errors)}`).toBe(true);
    },
    check(value: unknown) {
      return validate(value) as boolean;
    },
  };
}
