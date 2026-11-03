/**
 * S8-B2 (ANX-08, DX-245, Q-10) · tool argument JSON Schemas from the catalog's
 * zod schemas, without a new dependency.
 *
 * Proves: every catalog tool converts and compiles under ajv 2020 strict; each
 * schema accepts the tool's positive samples (which zod accepts too) and
 * rejects its negative ones (which zod rejects too); over mutations of every
 * positive sample the JSON Schema is never stricter than zod (ajv rejects ⇒ zod
 * rejects) and, for a tool whose zod schema has no refinement or trim, exactly
 * as strict (ajv accepts ⇔ zod accepts); strict objects are
 * `additionalProperties: false`; an unsupported node throws
 * `UNSUPPORTED_ZOD_NODE` with its path; the materialized entry carries the
 * catalog summary, effect class and egress class.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AI_NATIVE_TOOL_CATALOG } from "../src/ai-native/gateway/policy";
import { TOOL_EGRESS_CLASSES } from "../src/ai-native/provider/egress-classes";
import { AiNativeMaterializedToolSchema } from "../src/ai-native/provider/materializer.contract";
import { JSON_SCHEMA_DIALECT, UnsupportedZodNodeError, zodToJsonSchema } from "../src/ai-native/provider/materialize/json-schema";
import { catalogTool, catalogToolSchemas, copyTool } from "../src/ai-native/provider/materialize/tool-schemas";

const ANALYSIS_SAMPLES = resolve(__dirname, "../../../packages/contracts/ai-native/analysis/samples");
const spec = (name: string) => (JSON.parse(readFileSync(resolve(ANALYSIS_SAMPLES, name), "utf8")) as { spec: unknown }).spec;

const id = (prefix: string, fill = "a") => `${prefix}_${fill.repeat(20)}`;
const RUN = "rrun_0a05000000000000000000000000beef";
const OTHER_RUN = "rrun_ffff000000000000000000000000ffff";
const ALPHA = "alpha-demo";
const MKT = id("mkt");
const DRAFT = id("dft");
const REVISION = `dr_${"b".repeat(20)}`;
const XPT = id("xpt");
const PLAN = `pl_${"c".repeat(20)}`;
const RANGE = { start_inclusive_utc_ms: Date.UTC(2024, 1, 20), end_exclusive_utc_ms: Date.UTC(2024, 1, 24) };
const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const WINDOWS = { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
  holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") };
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const SOURCE = { alpha_id: "a_xpt_imported", alpha_version_id: "av_xpt_imported_1_0_0" };
const PROFILE_REF = { operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN }, receipt_read_at_utc_ms: null };
const SCOPE = { lane: null, window: null, fold: null };
const OBSERVATION = { assertion: "OOS Sharpe stays positive", value: null, method: null, scope: SCOPE, run_id: null, refs: [PROFILE_REF] };

interface Samples {
  positive: unknown[];
  /** Structural negatives (wrong type, missing required, bounds, enum, pattern, unknown key): JSON Schema and zod both reject. */
  negative: unknown[];
}

/** One entry per catalog tool (a tool without samples fails the suite). */
const SAMPLES: Record<string, Samples> = {
  "research.read_session_context": { positive: [{}, { components: ["instruction"] }], negative: [{ components: [] }, { components: ["nope"] }] },
  "research.read_evidence": { positive: [{ run_id: RUN }, { run_id: RUN, sections: ["core", "metrics"] }], negative: [{}, { run_id: "run-1" }, { run_id: RUN, sections: ["prose"] }] },
  "research.read_alpha": { positive: [{ alpha_id: ALPHA }], negative: [{}, { alpha_id: "-bad" }, { alpha_id: ALPHA, workspace_id: "ws_b" }] },
  "research.read_capabilities": { positive: [{}], negative: [{ atlas: true }] },
  "research.read_run_spec": { positive: [{ run_id: RUN }], negative: [{ run_id: "../etc/passwd" }, {}] },
  "research.list_runs": { positive: [{}, { q: "rsi", limit: 10, ids: [RUN], status: ["COMPLETED"] }], negative: [{ limit: 51 }, { sql: "select 1" }, { limit: 1.5 }, { ids: [] }] },
  "research.read_evidence_bundle": { positive: [{ run_id: RUN }, { run_id: RUN, lane: "HISTORICAL" }], negative: [{ run_id: RUN, lane: "BOTH" }, { lane: "HISTORICAL" }] },
  "research.read_split": { positive: [{ run_id: RUN, lane: "CURRENT_SOURCE" }], negative: [{ run_id: RUN }, { run_id: RUN, lane: "BOTH" }] },
  "research.read_search": { positive: [{ run_id: RUN, lane: "CURRENT_SOURCE", limit: 200 }, { run_id: RUN, lane: "HISTORICAL", fold: "3" }],
    negative: [{ run_id: RUN, lane: "CURRENT_SOURCE", limit: 201 }, { run_id: RUN, lane: "CURRENT_SOURCE", continuation: "abc" }] },
  "research.read_freeze": { positive: [{ run_id: RUN, lane: "HISTORICAL", fold: 3 }, { run_id: RUN, lane: "CURRENT_SOURCE", view: "WHAT_IF_BASIS" }],
    negative: [{ run_id: RUN, lane: "HISTORICAL", fold: 0 }, { run_id: RUN, lane: "HISTORICAL", view: "LATEST" }] },
  "research.read_replay": { positive: [{ run_id: RUN, view: "CHILD_AUDIT", fold: "fold_0" }, { run_id: RUN, view: "HISTORICAL", at_ordinal: 3 },
    /* S10-C1 (BR-27, F5-01) */ { run_id: RUN, view: "WINDOW_ANALYTICS", window: "HOLDOUT" }, { run_id: RUN, view: "WINDOW_COMPARE", other_run_id: OTHER_RUN },
    { run_id: RUN, view: "CHILD_AUDIT_COMPANION", fold: "fold_0" }, { run_id: RUN, view: "FIXED_OBSERVATIONS" }],
    negative: [{ run_id: RUN }, { run_id: RUN, view: "HISTORICAL", cursor: "bad cursor" }, { run_id: RUN, view: "HISTORICAL", at_ordinal: -1 }] },
  "research.read_series": { positive: [{ run_id: RUN, lane: "CURRENT_SOURCE", kind: "EQUITY" }], negative: [{ run_id: RUN, lane: "CURRENT_SOURCE", kind: "PRICE" }, { run_id: RUN, kind: "EQUITY" }] },
  "research.read_compare": { positive: [{ alpha_id: ALPHA, mode: "pair", run_ids: [RUN, OTHER_RUN] }, { alpha_id: ALPHA, mode: "attempts" }],
    negative: [{ alpha_id: ALPHA, mode: "pair", run_ids: [RUN] }, { alpha_id: ALPHA, mode: "all" }] },
  "research.read_lineage": { positive: [{ alpha_id: ALPHA }, { alpha_id: ALPHA, limit: 128 }], negative: [{ alpha_id: ALPHA, limit: 129 }, {}] },
  "research.read_report": { positive: [{ run_id: RUN }, { run_id: RUN, continuation: "anc1.xx" }], negative: [{ run_id: RUN, continuation: "x" }, {}] },
  "research.read_release_candidate": { positive: [{ run_id: RUN, view: "PACK" }], negative: [{ run_id: RUN, view: "DRAFT" }] },
  "research.search_lexical": { positive: [{ query: "rsi", kinds: ["PARAMETER"], limit: 50 }], negative: [{ query: "x" }, { query: "rsi", limit: 51 }, {}] },
  "market.resolve_context": { positive: [{ source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: RANGE }],
    negative: [{ source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h" }, { source_kind: "SCRAPE", symbol: "BTCUSDT", timeframe: "1h", range: RANGE }] },
  "market.read_bars": { positive: [{ binding_ref: MKT }, { binding_ref: MKT, cursor: "t:123", limit: 128 }], negative: [{ binding_ref: "mkt_1" }, { binding_ref: MKT, limit: 2_049 }] },
  "market.find_episodes": { positive: [{ binding_ref: MKT, predicate: { feature: "body_ratio", op: ">", value: "0.8" } }],
    negative: [{ binding_ref: MKT }, { binding_ref: MKT, predicate: { feature: "body_ratio", op: ">", value: "0.8" }, max_bars: 0 }] },
  "analysis.execute": { positive: ["job.formula.json", "job.candle_features.json", "job.episodes.json", "job.event_study.json"].map((name) => ({ spec: spec(name) })),
    negative: [{}, { spec: { kind: "SHELL" } }] },
  "draft.read": { positive: [{ draft_id: DRAFT }, { draft_id: DRAFT, revision_id: REVISION, max_chars: 512 }], negative: [{ draft_id: DRAFT, max_chars: 9_000 }, { draft_id: "dft_1" }] },
  "draft.propose_change": {
    positive: [{ draft_id: DRAFT, base_revision_id: REVISION, edits: [{ start_line: 1, end_line: 1, replacement: "x" }],
      summary: { title: "Add a volatility gate", adds: ["gate"], keeps: ["entrypoint"] } }],
    negative: [{ draft_id: DRAFT, base_revision_id: REVISION, edits: [], summary: { title: "t", adds: [], keeps: [] } }, { draft_id: DRAFT, base_revision_id: REVISION }],
  },
  "preview.request": {
    positive: [{ draft_id: DRAFT, target: { kind: "WORKSPACE_REVISION", revision_id: REVISION }, mode: "TARGET", pins: { fast: 12, slow: 48, gate: { decimal: "0.003" }, notional: 1000 },
      binding_ref: MKT, window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 } }],
    negative: [{ draft_id: DRAFT }, { draft_id: DRAFT, target: { kind: "WORKSPACE_REVISION", revision_id: REVISION }, mode: "TARGET", pins: {}, binding_ref: MKT,
      window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 }, idempotency_key: "x" }],
  },
  "authoring.read_validation": { positive: [{ draft_id: DRAFT }, { draft_id: DRAFT, validation_id: id("val") }], negative: [{ validation_id: id("val") }, { draft_id: DRAFT, validation_id: "val_1" }] },
  "experiments.prepare": {
    positive: [
      { question: "Does the pinned RSI keep an OOS edge?", source: SOURCE, data: DATA, windows: WINDOWS, pins: { rsi_length: 14 }, random_seed: 7 },
      { question: "Does RSI 9 beat RSI 14 on three windows?", data: DATA, random_seed: 7, batch: {
        configs: [{ config_key: "a", source: SOURCE, pins: { rsi_length: 14 } }, { config_key: "b", source: SOURCE, pins: { rsi_length: 9 } }],
        window_sets: [{ window_key: "w1", windows: WINDOWS }], baseline_config_key: "a" } },
    ],
    negative: [{ source: SOURCE }, { question: "q", source: SOURCE, workspace_id: "ws" }, { question: "q", source: SOURCE, random_seed: -1 }],
  },
  "experiments.read": { positive: [{ experiment_id: XPT }, { experiment_id: XPT, plan_revision_id: PLAN }], negative: [{}, { experiment_id: "xpt_1" }] },
  "experiments.steer": { positive: [{ experiment_id: XPT, supersedes_plan_revision_id: PLAN, steer: { kind: "CHEAPEST_ONLY" } }, { experiment_id: XPT, supersedes_plan_revision_id: PLAN,
    steer: { kind: "ONLY", node_keys: ["b.w1", "b.w2"] } }], negative: [{ experiment_id: XPT, supersedes_plan_revision_id: PLAN }, { experiment_id: XPT, supersedes_plan_revision_id: PLAN, steer: { kind: "ALL" } }] },
  "experiments.review_remaining": { positive: [{ experiment_id: XPT, supersedes_plan_revision_id: PLAN }, { experiment_id: XPT, supersedes_plan_revision_id: PLAN, node_keys: ["a.w1"] }],
    negative: [{ experiment_id: XPT }, { experiment_id: XPT, supersedes_plan_revision_id: PLAN, node_keys: [] }] },
  "reviews.submit": {
    positive: [{ alpha_id: ALPHA, observations: [], assessment: null, keep: [{ text: "a.w2 is positive", refs: ["new:0"] }], limits: [], next_test: null, decision: null },
      { alpha_id: ALPHA, observations: [OBSERVATION], assessment: null, keep: [], limits: [], next_test: { question: "q", reason: "r", refs: [] },
        decision: { decision: "CONTINUE", rationale: "keep going", refs: [] } }],
    negative: [{ alpha_id: ALPHA, observations: [], keep: [], limits: [], next_test: null, decision: null },
      { alpha_id: ALPHA, observations: [], assessment: null, keep: [{ text: "", refs: [] }], limits: [], next_test: null, decision: null }],
  },
  "observations.propose": { positive: [{ alpha_id: ALPHA, observation: OBSERVATION }, { alpha_id: ALPHA, observation: { ...OBSERVATION, role: "STRENGTH" } }],
    negative: [{ alpha_id: ALPHA, observation: { ...OBSERVATION, refs: [] } }, { alpha_id: ALPHA, observation: { ...OBSERVATION, role: "OPINION" } }] },
  "decisions.propose": { positive: [{ alpha_id: ALPHA, decision: "CONTINUE", rationale: "x", refs: [], assessment_ids: [] }],
    negative: [{ alpha_id: ALPHA, decision: "SHIP", rationale: "x", refs: [], assessment_ids: [] }, { alpha_id: ALPHA, decision: "CONTINUE", rationale: "x", refs: [] }] },
  "profiles.read": { positive: [{ alpha_id: ALPHA }], negative: [{}, { alpha_id: ALPHA, depth: 2 }] },
  "readouts.read": { positive: [{ experiment_id: XPT }, { run_id: "r1" }, { experiment_id: XPT, node_id: id("nod") }], negative: [{ experiment_id: "x" }, { node_id: "nod_1" }] },
  // S10-C1 (BR-27)
  "research.read_run_progress": { positive: [{ run_id: RUN, view: "CONSOLE" }, { run_id: RUN, view: "CONSOLE", after_seq: 40, limit: 100 }, { run_id: RUN, view: "SPARKLINE" }],
    negative: [{ run_id: RUN }, { run_id: RUN, view: "STREAM" }, { run_id: RUN, view: "CONSOLE", limit: 201 }, { run_id: "../run", view: "CONSOLE" }] },
  // S11-K1 (A: §4.2, R1)
  "research.diagnose": { positive: [{ alpha_id: ALPHA, intent: "COST_VS_SIGNAL" }, { alpha_id: ALPHA, intent: "VERSION_IMPROVEMENT_WHY", run_ids: [RUN], baseline_run_id: RUN,
    experiment_id: XPT, hypothesis_id: id("asm") }], negative: [{ alpha_id: ALPHA }, { alpha_id: ALPHA, intent: "WHY" }, { alpha_id: ALPHA, intent: "NO_FILL_CAUSE", run_ids: Array(10).fill(RUN) },
    { alpha_id: ALPHA, intent: "NO_FILL_CAUSE", note: "free text" }, { alpha_id: ALPHA, intent: "NO_FILL_CAUSE", hypothesis_id: "asm_1" }] },
  // A3 U-R3 (BR-11)
  "research.read_alpha_source": { positive: [{ alpha_id: "imported-alpha", alpha_version_id: "av_imported_alpha_1_0_0" },
    { alpha_id: "imported-alpha", alpha_version_id: "av_imported_alpha_1_0_0", line_from: 40, max_chars: 2048 }],
    negative: [{ alpha_id: "imported-alpha" }, { alpha_id: "imported-alpha", alpha_version_id: "v1" }, { alpha_id: "imported-alpha", alpha_version_id: "av_imported_alpha_1_0_0", line_from: 0 },
      { alpha_id: "imported-alpha", alpha_version_id: "av_imported_alpha_1_0_0", max_chars: 9000 }, { alpha_id: "Imported", alpha_version_id: "av_imported_alpha_1_0_0" },
      { alpha_id: "imported-alpha", alpha_version_id: "av_imported_alpha_1_0_0", path: "/etc/passwd" }] },
};

const ajv = () => new Ajv2020({ strict: true, allErrors: true });
const zodOk = (schema: z.ZodTypeAny, value: unknown) => schema.safeParse(value).success;

/** Deterministic mutations of a sample: each key removed, each value replaced by a wrong-typed one, an unknown key added at every object. */
function mutations(value: unknown, depth = 0): unknown[] {
  const replacements: unknown[] = [null, 12345, -1, 1.5, "x", "", true, [], {}];
  if (depth > 6) return [];
  if (Array.isArray(value)) {
    const out: unknown[] = [[...value, value[0] ?? "extra"]];
    value.forEach((item, index) => {
      for (const mutant of mutations(item, depth + 1)) out.push(value.map((other, at) => (at === index ? mutant : other)));
    });
    if (value.length > 0) out.push(value.slice(1));
    return out;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: unknown[] = [{ ...record, __unexpected: 1 }];
    for (const key of Object.keys(record)) {
      const { [key]: _removed, ...rest } = record;
      out.push(rest);
      for (const replacement of replacements) out.push({ ...record, [key]: replacement });
      for (const mutant of mutations(record[key], depth + 1)) out.push({ ...record, [key]: mutant });
    }
    return out;
  }
  return replacements.filter((item) => item !== value);
}

describe("AI Native S8-B2 · tool argument JSON Schemas (DX-245)", () => {
  it("every catalog tool has samples, converts, compiles under ajv 2020 strict and is a valid materialized tool entry", () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(AI_NATIVE_TOOL_CATALOG.map((tool) => tool.name).sort());
    const converted = catalogToolSchemas();
    expect(converted).toHaveLength(AI_NATIVE_TOOL_CATALOG.length);
    expect(converted).toHaveLength(37); // S10-C1 (BR-27): + research.read_run_progress; S11-K1: + research.diagnose; A3 U-R3: + research.read_alpha_source
    for (const [index, entry] of converted.entries()) {
      const definition = AI_NATIVE_TOOL_CATALOG[index];
      expect(entry.tool).toMatchObject({ name: definition.name, description: definition.request_summary, effect_class: definition.effect_class,
        data_class: TOOL_EGRESS_CLASSES[definition.name] });
      expect(AiNativeMaterializedToolSchema.safeParse(entry.tool).success, definition.name).toBe(true);
      expect(entry.tool.arguments_json_schema).toMatchObject({ $schema: JSON_SCHEMA_DIALECT, type: "object", additionalProperties: false });
      expect(() => ajv().compile(entry.tool.arguments_json_schema), definition.name).not.toThrow();
      expect(JSON.stringify(entry.tool.arguments_json_schema)).not.toMatch(/"x-|"\$ref"/);
    }
    expect(catalogTool("research.unknown_tool")).toBeNull();
  });

  it("each schema accepts the tool's positive samples and rejects its negative ones, in agreement with zod", () => {
    for (const definition of AI_NATIVE_TOOL_CATALOG) {
      const validate = ajv().compile(catalogTool(definition.name)!.tool.arguments_json_schema);
      const samples = SAMPLES[definition.name];
      expect(samples.positive.length, definition.name).toBeGreaterThan(0);
      expect(samples.negative.length, definition.name).toBeGreaterThan(0);
      for (const sample of samples.positive) {
        expect(zodOk(definition.arguments, sample), `zod + ${definition.name} ${JSON.stringify(sample)}`).toBe(true);
        expect(validate(sample), `ajv + ${definition.name} ${JSON.stringify(sample)} ${JSON.stringify(validate.errors)}`).toBe(true);
      }
      for (const sample of [...samples.negative, null, [], "x", 1]) {
        expect(zodOk(definition.arguments, sample), `zod − ${definition.name} ${JSON.stringify(sample)}`).toBe(false);
        expect(validate(sample), `ajv − ${definition.name} ${JSON.stringify(sample)}`).toBe(false);
      }
    }
  });

  it("over mutations of every positive sample the JSON Schema is never stricter than zod, and exactly as strict where zod has no refinement or trim", () => {
    let exact = 0;
    let checked = 0;
    for (const definition of AI_NATIVE_TOOL_CATALOG) {
      const { tool, notes } = catalogTool(definition.name)!;
      const validate = ajv().compile(tool.arguments_json_schema);
      const strictlyEqual = notes.refinements.length === 0 && notes.transforms_ignored.length === 0;
      if (strictlyEqual) exact += 1;
      for (const sample of SAMPLES[definition.name].positive) {
        for (const mutant of mutations(sample)) {
          const json = validate(mutant);
          const zod = zodOk(definition.arguments, mutant);
          checked += 1;
          // Never stricter: a value the JSON Schema refuses, zod refuses too.
          if (!json) expect(zod, `${definition.name} ajv refused what zod accepts: ${JSON.stringify(mutant)}`).toBe(false);
          if (strictlyEqual) expect(json, `${definition.name} ajv/zod differ on ${JSON.stringify(mutant)}`).toBe(zod);
        }
      }
    }
    expect(exact).toBeGreaterThanOrEqual(10);
    expect(checked).toBeGreaterThan(1_000);
  });

  it("covers the node kinds of DX-245 and throws UNSUPPORTED_ZOD_NODE with the path for anything else", () => {
    const { schema, notes } = zodToJsonSchema(z.object({
      text: z.string().min(2).max(5).regex(/^[a-z]+$/),
      exact: z.string().length(3),
      count: z.number().int().min(1).max(9),
      ratio: z.number().gt(0).lt(1),
      flag: z.boolean(),
      kind: z.enum(["A", "B"]),
      one: z.literal("one"),
      list: z.array(z.string()).min(1).max(3),
      maybe: z.string().optional(),
      none: z.string().nullable(),
      either: z.union([z.string(), z.number()]),
      tagged: z.discriminatedUnion("kind", [z.object({ kind: z.literal("x"), x: z.number() }).strict(), z.object({ kind: z.literal("y") }).strict()]),
      map: z.record(z.string().regex(/^[a-z]+$/), z.number()),
      loose: z.object({ a: z.string() }),
      checked: z.string().refine((value) => value !== "no"),
    }).strict());
    expect(schema).toMatchObject({
      $schema: JSON_SCHEMA_DIALECT, type: "object", additionalProperties: false,
      properties: {
        text: { type: "string", minLength: 2, maxLength: 5, pattern: "^[a-z]+$" },
        exact: { type: "string", minLength: 3, maxLength: 3 },
        count: { type: "integer", minimum: 1, maximum: 9 },
        ratio: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 },
        flag: { type: "boolean" },
        kind: { type: "string", enum: ["A", "B"] },
        one: { type: "string", const: "one" },
        list: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3 },
        maybe: { type: "string" },
        none: { anyOf: [{ type: "string" }, { type: "null" }] },
        either: { anyOf: [{ type: "string" }, { type: "number" }] },
        map: { type: "object", additionalProperties: { type: "number" }, propertyNames: { pattern: "^[a-z]+$" } },
        loose: { type: "object", properties: { a: { type: "string" } }, required: ["a"] },
      },
    });
    expect((schema.required as string[]).includes("maybe")).toBe(false);
    expect((schema.properties as Record<string, Record<string, unknown>>).loose.additionalProperties).toBeUndefined();
    expect(notes.refinements).toEqual(["$.checked"]);
    expect(() => ajv().compile(schema)).not.toThrow();

    const unsupported: Array<[z.ZodTypeAny, string, string]> = [
      [z.object({ when: z.date() }).strict(), "$.when", "ZodDate"],
      [z.object({ n: z.string().transform((value) => value.length) }).strict(), "$.n", "ZodEffects.transform"],
      [z.object({ e: z.string().email() }).strict(), "$.e", "ZodString.email"],
      [z.object({ i: z.string().regex(/a/i) }).strict(), "$.i", "ZodString.regex/i"],
      [z.object({ t: z.tuple([z.string()]) }).strict(), "$.t", "ZodTuple"],
      [z.object({ a: z.any() }).strict(), "$.a", "ZodAny"],
      [z.object({ r: z.record(z.number(), z.string()) }).strict(), "$.r", "ZodRecord.key"],
      [z.object({ l: z.array(z.lazy(() => z.string())) }).strict(), "$.l[]", "ZodLazy"],
    ];
    for (const [schemaIn, path, node] of unsupported) {
      const error = (() => {
        try {
          zodToJsonSchema(schemaIn);
          return null;
        } catch (caught) {
          return caught;
        }
      })();
      expect(error, node).toBeInstanceOf(UnsupportedZodNodeError);
      expect(error).toMatchObject({ code: "UNSUPPORTED_ZOD_NODE", path, node });
    }
  });

  it("converts once per process and hands out schemas the caller cannot mutate through the cache", () => {
    const first = catalogTool("reviews.submit")!;
    expect(catalogTool("reviews.submit")).toBe(first);
    expect(first.tool.arguments_json_schema).toMatchObject({ required: ["alpha_id", "observations", "assessment", "keep", "limits", "next_test", "decision"] });
    const copy = copyTool(first.tool);
    (copy.arguments_json_schema.properties as Record<string, unknown>).alpha_id = { type: "number" };
    expect((first.tool.arguments_json_schema.properties as Record<string, unknown>).alpha_id).toMatchObject({ type: "string" });
  });
});
