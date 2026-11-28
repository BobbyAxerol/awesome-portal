/**
 * A3-C item 3 (A3 §8.4, C6, DX-441, F71) · the field manifest enumerates what `research.read_alpha` and
 * `research.read_run_spec` return.
 *
 * Before: `quantbt_rag_field_manifest.json` held only `$` for `researchAlphaRegistryListV1` (the body sits under an
 * external `$ref` the builder kept opaque, GAP-A2-02) and no row under `$.requested_spec.*` (published as an opaque object),
 * so the runtime field counts of `alpha_source_version` and `data_requested_spec` read 0 / 1 whatever the tools returned
 * (RAG_COVERAGE_REPORT.md §10.3). The builder now expands an external ref present in the tree and binds the requested
 * spec to the two published requested-spec schemas (`--expand-external`, `--bind-opaque`, mapping 0.5.0).
 *
 * Proves, on contracts fixtures shaped as the tools return them: every JSON path of a registry list and of a requested-spec
 * response is a manifest row of its operation (a free-form map's keys count under the map row), the rows of the two
 * operations are no longer only `$`, and the coverage document's denominators are the manifest's.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { upstreamPathOf } from "../src/ai-native/context/rag-coverage";
import { writeBoundedRows, writeBoundedSections } from "../src/ai-native/gateway/tool-registry";

const REPO = resolve(__dirname, "../../..");
const manifest = JSON.parse(readFileSync(resolve(REPO, "upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json"), "utf8")) as {
  mapping_version: string;
  groups: Array<{ group: string; fields: Array<{ schema_path: string; reader_operation: string; field_type: string; additionalProperties?: boolean }> }>;
  retrieval_coverage: { manifest: { fields: number } };
};
const coverage = JSON.parse(readFileSync(resolve(REPO, "packages/contracts/ai-native/evals/rag-coverage.v1.json"), "utf8")) as {
  manifest: { fields: number; groups: number };
  measurements: { catalog: { fields: number }; retrieval: { per_group: Record<string, { reachable_share: string }> } };
};
const fixture = (name: string) => JSON.parse(readFileSync(resolve(REPO, "packages/contracts/fixtures", name), "utf8")) as Record<string, unknown>;

const rows = manifest.groups.flatMap((group) => group.fields.map((field) => ({ ...field, group: group.group })));
const rowsOf = (operation: string) => rows.filter((row) => row.reader_operation === operation);

/** Every key path of a JSON value in the manifest's notation (`$.a.b`, arrays `[*]`). */
function jsonPaths(value: unknown, path = "$", out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) jsonPaths(item, `${path}[*]`, out);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      out.add(`${path}.${key}`);
      jsonPaths(item, `${path}.${key}`, out);
    }
  }
  return out;
}

/** The returned paths no row of the operation names (a path under a map row is that map's); `tool` rebases a tool result first. */
function unmapped(operation: string, body: unknown, tool?: string): string[] {
  const own = rowsOf(operation);
  const paths = new Set(own.map((row) => row.schema_path));
  const maps = own.filter((row) => row.additionalProperties === true).map((row) => row.schema_path);
  return [...jsonPaths(body)].map((path) => (tool ? upstreamPathOf(tool, path) : path))
    .filter((path) => path !== "$" && !paths.has(path) && !paths.has(`${path}[*]`) && !maps.some((map) => path.startsWith(`${map}.`)));
}

/** The receipt envelope every research tool result starts with (`receiptHead`): not manifest fields. */
const ENVELOPE = new Set(["$.source_kind", "$.operation_id", "$.group", "$.ref", "$.complete", "$.continuation", "$.row_count", "$.absence"]);
const outsideEnvelope = (paths: string[]) => paths.filter((path) => ![...ENVELOPE].some((key) => path === key || path.startsWith(`${key}.`)));

describe("A3-C · C6 field rows for research.read_alpha and research.read_run_spec", () => {
  it("is mapping 0.6.0 (0.5.0 rows kept) and the two operations have rows below the body", () => {
    expect(manifest.mapping_version).toBe("0.6.0"); // A3 W3D: 0.6.0 adds the 13 EvidenceHub.core.execution_refusals rows (W2B, F10b)
    expect(rowsOf("researchAlphaRegistryListV1").filter((row) => row.schema_path !== "$").length).toBeGreaterThan(40);
    expect(rowsOf("researchRunRequestedSpecGetV1").filter((row) => row.schema_path.startsWith("$.requested_spec.")).length).toBeGreaterThan(60);
    expect(new Set(rowsOf("researchAlphaRegistryListV1").map((row) => row.group))).toEqual(new Set(["alpha_source_version"]));
    expect(new Set(rowsOf("researchRunRequestedSpecGetV1").map((row) => row.group))).toEqual(new Set(["data_requested_spec"]));
  });

  it("every path of a registry list (research.read_alpha) is a manifest row", () => {
    const body = fixture("research-alpha-import.registry.valid.json");
    expect(jsonPaths(body).size).toBeGreaterThan(30);
    expect(unmapped("researchAlphaRegistryListV1", body)).toEqual([]);
  });

  it("every path of a requested-spec response (research.read_run_spec) is a manifest row", () => {
    const spec = fixture("research-run-create.reproduction.valid.json").requested_spec;
    const body = { schema_version: "research.run-requested-spec.v1", run_id: "rrun_a", requested_spec: spec, requested_spec_digest: "a".repeat(64), alpha_id: "a",
      alpha_version_id: "av", execution_profile_id: "p", created_at_utc_ms: 1, clone: { intent_kind: "NEW", requires_fresh_preflight: true } };
    expect([...jsonPaths(body)].filter((path) => path.startsWith("$.requested_spec.")).length).toBeGreaterThan(20);
    expect(unmapped("researchRunRequestedSpecGetV1", body)).toEqual([]);
  });

  it("a tool result, rebased by its declared reader view, maps onto the same rows (what the runtime count compares)", () => {
    const registry = fixture("research-alpha-import.registry.valid.json") as { entries: unknown[] } & Record<string, unknown>;
    const { entries, ...page } = registry;
    const head = { source_kind: "REAL", operation_id: "researchAlphaRegistryListV1", group: "alpha_source_version", ref: { alpha_id: "a" }, complete: true, continuation: null };
    const alpha = JSON.parse(writeBoundedRows({ ...head, alpha_id: "a", source: null, draft_sources: [], draft_sources_cut: false, registry: page }, "registry_entries", entries).content);
    const alphaLeft = outsideEnvelope(unmapped("researchAlphaRegistryListV1", alpha, "research.read_alpha"));
    expect(alphaLeft.filter((path) => path.startsWith("$.entries") || ["$.schema_version", "$.total", "$.next_cursor"].includes(path))).toEqual([]);
    expect(unmapped("researchAlphaRegistryListV1", alpha)).toContain("$.registry_entries[*].alpha_id"); // without the rebase the count read 0

    const spec = fixture("research-run-create.reproduction.valid.json").requested_spec;
    const identity = { schema_version: "research.run-requested-spec.v1", run_id: "rrun_a", requested_spec_digest: "a".repeat(64), alpha_id: "a", alpha_version_id: "av",
      execution_profile_id: "p", created_at_utc_ms: 1, clone: { intent_kind: "NEW", requires_fresh_preflight: true } };
    const runSpec = JSON.parse(writeBoundedSections({ ...head, progress: { state: "NOT_AVAILABLE_IN_PROCESS", reason: "x" } },
      [["identity", identity], ["requested_spec", spec]]).content);
    expect(outsideEnvelope(unmapped("researchRunRequestedSpecGetV1", runSpec, "research.read_run_spec")).filter((path) => !path.startsWith("$.progress"))).toEqual([]);
  });

  it("the coverage document's denominators are the manifest's rows", () => {
    expect(coverage.manifest.fields).toBe(rows.length);
    expect(coverage.measurements.catalog.fields).toBe(rows.length);
    expect(manifest.retrieval_coverage.manifest.fields).toBe(rows.length);
    for (const group of manifest.groups) {
      expect(coverage.measurements.retrieval.per_group[group.group]!.reachable_share.split("/")[1], group.group).toBe(String(group.fields.length));
    }
  });
});
