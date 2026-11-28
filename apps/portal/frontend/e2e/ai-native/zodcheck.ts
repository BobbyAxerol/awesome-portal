/**
 * AI Native lane · contract checks for every body the stubs serve or receive.
 *
 * The control-api zod modules are imported read-only (the same schemas the
 * server parses with); the operation of a request is looked up in the
 * contract OpenAPI file (`packages/contracts/openapi/ai-native-session.openapi.json`),
 * and `aiNativeXxxV1` maps to `AiNativeXxxV1RequestSchema` /
 * `AiNativeXxxV1ResponseSchema`. A refusal must parse with one of the error
 * schemas the controllers publish. Nothing here decides an answer: it only
 * records `ok` / `fail` with the first issues, and the specs assert zero
 * failures.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as AnalysisZ from "../../../../control-api/src/ai-native/analysis/analysis.contract";
import * as AuthoringZ from "../../../../control-api/src/ai-native/authoring/authoring.contract";
import * as BaselineZ from "../../../../control-api/src/ai-native/memory/baseline.contract"; // S11-F1 (05 baseline comparability)
import * as BranchesZ from "../../../../control-api/src/ai-native/branches/branches.contract"; // S11-A1 (S11-B4 branches + evaluation scope)
import * as BriefsZ from "../../../../control-api/src/ai-native/briefs/briefs.contract"; // S11-F1 (01 session brief)
import * as CapsulesZ from "../../../../control-api/src/ai-native/capsules/capsules.contract";
import * as ContextZ from "../../../../control-api/src/ai-native/context/context.contract";
import * as DraftsZ from "../../../../control-api/src/ai-native/drafts/drafts.contract";
import * as ExperimentsZ from "../../../../control-api/src/ai-native/experiments/experiments.contract";
import * as MemoryZ from "../../../../control-api/src/ai-native/memory/memory.contract";
import * as PreferencesZ from "../../../../control-api/src/ai-native/preferences/preferences.contract"; // A4 QA-02 (DX-482)
import * as ProviderZ from "../../../../control-api/src/ai-native/provider/provider.contract";
import * as SessionZ from "../../../../control-api/src/ai-native/session.contract";
import * as UsageZ from "../../../../control-api/src/ai-native/usage/usage-v2.contract";

import { REPO } from "./paths";

interface SafeParser {
  safeParse(value: unknown): { success: boolean; error?: { issues: Array<{ path: Array<string | number>; message: string }> } };
}

const MODULES: Array<Record<string, unknown>> = [SessionZ, DraftsZ, AuthoringZ, ExperimentsZ, MemoryZ, CapsulesZ, ContextZ, ProviderZ, UsageZ, AnalysisZ, BranchesZ, BriefsZ, BaselineZ, PreferencesZ]; // S11-A1: + BranchesZ · S11-F1: + BriefsZ, BaselineZ

export function schema(name: string): SafeParser | null {
  for (const module of MODULES) {
    const candidate = module[name] as SafeParser | undefined;
    if (candidate && typeof candidate.safeParse === "function") return candidate;
  }
  return null;
}

const ERROR_SCHEMAS = [
  "AiNativeErrorSchema",
  "AiNativeAnalysisErrorSchema",
  "AiNativeDraftsErrorSchema",
  "AiNativeExperimentsErrorSchema",
  "AiNativeMemoryErrorSchema",
  "AiNativeProfileConflictErrorSchema",
];

/* ------------------------------------------------------------ route table */

interface RouteRow {
  method: string;
  template: string;
  pattern: RegExp;
  operationId: string;
}

const OPENAPI = join(REPO, "packages", "contracts", "openapi", "ai-native-session.openapi.json");

function loadRoutes(): RouteRow[] {
  const doc = JSON.parse(readFileSync(OPENAPI, "utf8")) as { paths: Record<string, Record<string, { operationId?: string }>> };
  const rows: RouteRow[] = [];
  for (const [template, operations] of Object.entries(doc.paths)) {
    const pattern = new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`);
    for (const [method, operation] of Object.entries(operations)) {
      if (!operation.operationId) continue;
      rows.push({ method: method.toUpperCase(), template, pattern, operationId: operation.operationId });
    }
  }
  return rows;
}

export const ROUTES = loadRoutes();

export function operationOf(method: string, pathname: string): string | null {
  // S11-A1: a literal segment wins over a parameter (`drafts/cold-entry` is not `drafts/{draftId}`), as the server routes it.
  const params = (template: string) => (template.match(/\{/g) ?? []).length;
  const rows = ROUTES.filter((row) => row.method === method && row.pattern.test(pathname)).sort((left, right) => params(left.template) - params(right.template));
  return rows[0]?.operationId ?? null;
}

const schemaBase = (operationId: string): string => `AiNative${operationId.slice("aiNative".length)}`;

/* ---------------------------------------------------------------- ledger */

export interface ZodFailure {
  label: string;
  schema: string;
  issues: string;
}

export class ZodLedger {
  ok = 0;
  fail = 0;
  skipped = 0;
  failures: ZodFailure[] = [];
  seen: Record<string, number> = {};

  check(label: string, schemaName: string, body: unknown): boolean {
    const parser = schema(schemaName);
    if (!parser) {
      this.fail += 1;
      this.failures.push({ label, schema: schemaName, issues: "schema not exported" });
      return false;
    }
    const result = parser.safeParse(body);
    this.seen[schemaName] = (this.seen[schemaName] ?? 0) + 1;
    if (result.success) {
      this.ok += 1;
      return true;
    }
    this.fail += 1;
    const issues = JSON.stringify((result.error?.issues ?? []).slice(0, 6).map((issue) => [issue.path.join("."), issue.message])).slice(0, 700);
    this.failures.push({ label, schema: schemaName, issues });
    return false;
  }

  /** Request body (POST / PATCH) or query (GET) of an operation. */
  request(operationId: string, value: unknown): void {
    this.check(`${operationId} request`, `${schemaBase(operationId)}RequestSchema`, value);
  }

  /** 2xx body of an operation. */
  response(operationId: string, status: number, body: unknown): void {
    this.check(`${operationId} ${status}`, `${schemaBase(operationId)}ResponseSchema`, body);
  }

  /** A refusal: it must parse with one of the published error schemas. */
  refusal(label: string, body: unknown): void {
    for (const name of ERROR_SCHEMAS) {
      const parser = schema(name);
      if (parser?.safeParse(body).success) {
        this.ok += 1;
        this.seen[name] = (this.seen[name] ?? 0) + 1;
        return;
      }
    }
    this.fail += 1;
    this.failures.push({ label, schema: ERROR_SCHEMAS.join("|"), issues: JSON.stringify(body).slice(0, 400) });
  }

  summary(): { ok: number; fail: number; failures: ZodFailure[]; seen: Record<string, number> } {
    return { ok: this.ok, fail: this.fail, failures: this.failures.slice(0, 40), seen: this.seen };
  }
}
