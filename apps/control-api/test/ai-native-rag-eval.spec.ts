/**
 * AI Native ANX-02 · RAG evaluation harness (S2-D1, DX-73; V11 §12.12
 * deterministic and retrieval layers; HF-V11-02…09, 11, 12, 19).
 *
 * Runs every `evaluation_cases` entry of the field manifest
 * (`upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json`):
 * DETERMINISTIC cases need their `expected_reader` in `AI_NATIVE_TOOL_CATALOG`
 * (missing readers fail as one named list), every referenced manifest field
 * to exist and the absence fields to name a typed absence; RETRIEVAL cases
 * need `expected_refs` to resolve in the contracts fixture and
 * `expected_absence` not to resolve.
 *
 * What it never does: it never calls a service, a database or a provider,
 * never skips or todo-marks a case, never rewrites the manifest or a fixture,
 * and never treats a fixture answer as a runtime receipt (receipts stay
 * NOT_RUN in RAG_COVERAGE_REPORT.md).
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { AI_NATIVE_TOOL_CATALOG } from "../src/ai-native/gateway/policy";

const REPO_ROOT = resolve(__dirname, "../../..");
const MANIFEST_PATH = resolve(REPO_ROOT, "upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json");
const FIXTURE_DIR = resolve(REPO_ROOT, "packages/contracts/fixtures");

/** S2_COMMON.md "Group → package → tool" vocabulary. */
const S2_TOOLS = [
  "research.read_alpha", "research.read_capabilities", "research.read_run_spec", "research.list_runs",
  "research.read_evidence", "research.read_evidence_bundle", "research.read_split", "research.read_search",
  "research.read_freeze", "research.read_replay", "research.read_series", "research.read_compare",
  "research.read_lineage", "research.read_report", "research.read_release_candidate", "research.search_lexical",
] as const;
const TYPED_ABSENCE = "typed absence via sibling";

type CaseKind = "DETERMINISTIC" | "RETRIEVAL";
interface EvaluationCase {
  id: string;
  kind: CaseKind;
  question: string;
  expected_reader: string;
  expected_refs: string[];
  expected_absence?: string[];
  fixture?: string;
  fixture_root?: string;
  manifest_fields?: string[];
  hf_v11: string[];
  business_question?: string;
  must_not_conclude?: string;
}
interface ManifestField {
  field_id: string;
  consumer_state: string;
  availability_rule: string | null;
  evaluation_cases: string[];
}
interface ManifestGroup {
  group: string;
  fields: ManifestField[];
  evaluation_cases?: EvaluationCase[];
}
interface Manifest {
  mapping_version: string;
  groups: ManifestGroup[];
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest;
const fields = new Map<string, ManifestField>();
for (const group of manifest.groups) for (const field of group.fields) fields.set(field.field_id, field);
const cases: { group: string; c: EvaluationCase }[] = manifest.groups.flatMap((group) =>
  (group.evaluation_cases ?? []).map((c) => ({ group: group.group, c })));
const deterministic = cases.filter(({ c }) => c.kind === "DETERMINISTIC");
const retrieval = cases.filter(({ c }) => c.kind === "RETRIEVAL");

/** A placeholder row (`<group>.<family>.NOT_PUBLISHED`) is itself the typed absence of its family. */
function namesTypedAbsence(field: ManifestField): boolean {
  if ((field.availability_rule ?? "").includes(TYPED_ABSENCE)) return true;
  return field.consumer_state === "NOT_PUBLISHED_IN_SCOPE" && field.field_id.endsWith(".NOT_PUBLISHED");
}

type Step = string | number | "*";
const STEP = /\.([A-Za-z_][A-Za-z0-9_]*)|\[(\*|\d+)\]/y;

function parsePath(path: string): Step[] {
  if (!path.startsWith("$")) throw new Error(`path must start with $: ${path}`);
  const steps: Step[] = [];
  STEP.lastIndex = 1;
  while (STEP.lastIndex < path.length) {
    const at = STEP.lastIndex;
    const match = STEP.exec(path);
    if (!match) throw new Error(`unparsable path ${path} at ${at}`);
    if (match[1] !== undefined) steps.push(match[1]);
    else steps.push(match[2] === "*" ? "*" : Number(match[2]));
  }
  return steps;
}

/** Nodes reached by a path; `[*]` means any element. A present key with a null value counts as resolved. */
function resolvePath(doc: unknown, path: string): unknown[] {
  let nodes: unknown[] = [doc];
  for (const step of parsePath(path)) {
    const next: unknown[] = [];
    for (const node of nodes) {
      if (step === "*") {
        if (Array.isArray(node)) next.push(...node);
      } else if (typeof step === "number") {
        if (Array.isArray(node) && step < node.length) next.push(node[step]);
      } else if (node !== null && typeof node === "object" && !Array.isArray(node)
        && Object.prototype.hasOwnProperty.call(node, step)) {
        next.push((node as Record<string, unknown>)[step]);
      }
    }
    nodes = next;
  }
  return nodes;
}

function caseFieldRefs(c: EvaluationCase): string[] {
  return c.kind === "DETERMINISTIC" ? [...c.expected_refs, ...(c.expected_absence ?? [])] : [...(c.manifest_fields ?? [])];
}

describe("AI Native RAG evaluation manifest (DX-73)", () => {
  it("is mapping 0.6.0 with at least 3 cases per V11 group and 36 overall, unique ids and S2 reader names", () => {
    expect(manifest.mapping_version).toBe("0.6.0"); // S11-C1: 0.4.0 adds retrieval_coverage; A3-C (C6): 0.5.0 enumerates the alpha registry and requested spec bodies (+176 rows, 0 removed); A3 W3D: 0.6.0 adds EvidenceHub.core.execution_refusals (+13 rows, 0 removed)
    expect(manifest.groups).toHaveLength(12);
    const thin = manifest.groups.filter((group) => (group.evaluation_cases ?? []).length < 3).map((group) => group.group);
    expect(thin, "groups below 3 cases").toEqual([]);
    expect(cases.length).toBeGreaterThanOrEqual(36);
    const ids = cases.map(({ c }) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const unknown = cases.filter(({ c }) => !(S2_TOOLS as readonly string[]).includes(c.expected_reader)).map(({ c }) => `${c.id}:${c.expected_reader}`);
    expect(unknown, "expected_reader outside the S2_COMMON tool table").toEqual([]);
    for (const { c } of cases) {
      expect(["DETERMINISTIC", "RETRIEVAL"]).toContain(c.kind);
      expect(c.question.length).toBeGreaterThan(0);
      expect(c.expected_refs.length).toBeGreaterThan(0);
      expect(c.hf_v11.every((id) => /^HF-V11-\d{2}$/.test(id))).toBe(true);
    }
  });

  it("covers the five business questions of V11 §12.8 as RETRIEVAL cases with a must-not-conclude note", () => {
    const rows = retrieval.filter(({ c }) => c.business_question).map(({ c }) => c);
    expect(rows.map((c) => c.business_question).sort()).toEqual(["BQ-1", "BQ-2", "BQ-3", "BQ-4", "BQ-5"]);
    for (const c of rows) expect((c.must_not_conclude ?? "").length).toBeGreaterThan(0);
  });

  it("keeps the per-field evaluation_cases back-references equal to the cases that name the field", () => {
    const expected = new Map<string, string[]>();
    for (const { c } of cases) {
      for (const fieldId of caseFieldRefs(c)) {
        const list = expected.get(fieldId) ?? [];
        if (!list.includes(c.id)) list.push(c.id);
        expected.set(fieldId, list);
      }
    }
    const drift: string[] = [];
    for (const [fieldId, field] of fields) {
      const want = expected.get(fieldId) ?? [];
      if (JSON.stringify(field.evaluation_cases) !== JSON.stringify(want)) drift.push(fieldId);
    }
    expect(drift, "fields whose evaluation_cases back-references drifted").toEqual([]);
  });
});

describe("AI Native RAG evaluation · DETERMINISTIC layer", () => {
  it("has every expected_reader in AI_NATIVE_TOOL_CATALOG (missing readers listed by name)", () => {
    const catalog = new Set(AI_NATIVE_TOOL_CATALOG.map((tool) => tool.name));
    const missing = [...new Set(deterministic.map(({ c }) => c.expected_reader))].filter((name) => !catalog.has(name)).sort();
    expect(missing, `missing readers: ${missing.join(", ")}`).toEqual([]);
  });

  for (const { group, c } of deterministic) {
    it(`${c.id} (${group}) references existing manifest fields and a typed absence`, () => {
      const refs = caseFieldRefs(c);
      const absent = refs.filter((fieldId) => !fields.has(fieldId));
      expect(absent, "manifest fields not found").toEqual([]);
      const untyped = (c.expected_absence ?? []).filter((fieldId) => !namesTypedAbsence(fields.get(fieldId) as ManifestField));
      expect(untyped, "absence fields whose availability_rule names no typed absence").toEqual([]);
      expect(refs.some((fieldId) => namesTypedAbsence(fields.get(fieldId) as ManifestField))).toBe(true);
    });
  }
});

describe("AI Native RAG evaluation · RETRIEVAL layer (contracts fixtures)", () => {
  for (const { group, c } of retrieval) {
    it(`${c.id} (${group}) resolves expected refs in ${basename(c.fixture ?? "")}`, () => {
      const fixture = c.fixture ?? "";
      expect(fixture).toMatch(/^packages\/contracts\/fixtures\/research-[A-Za-z0-9.-]+\.valid\.json$/);
      const file = resolve(FIXTURE_DIR, basename(fixture));
      expect(existsSync(file)).toBe(true);
      const doc: unknown = JSON.parse(readFileSync(file, "utf8"));
      const unresolved = c.expected_refs.filter((path) => resolvePath(doc, path).length === 0);
      expect(unresolved, "expected_refs that do not resolve").toEqual([]);
      const leaked = (c.expected_absence ?? []).filter((path) => resolvePath(doc, path).length > 0);
      expect(leaked, "expected_absence paths that resolve").toEqual([]);
      const mapped = c.manifest_fields ?? [];
      expect(mapped.length).toBeGreaterThan(0);
      expect(mapped.filter((fieldId) => !fields.has(fieldId)), "manifest_fields not found").toEqual([]);
    });
  }
});
