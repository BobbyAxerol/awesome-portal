/**
 * A3-W2E (A3 §8.6, §8.8, §14.4) · the live qualification workload of the six research questions, validate lane (no model call).
 *
 * `packages/contracts/ai-native/benchmark/diagnostic-qualification.v1.json` lists one entry per row of the A3 §8.6 table, in its
 * order, so a live run of the six questions is one command (`lanes.live.command`, the real spec it names) once a native provider is
 * bound. This spec proves the entries can be trusted before anyone pays for a run: schema-valid; each entry copies its
 * `diagnostic-retrieval.v1.json` case verbatim (question, task kind, sources, fields, absences, must-not; never invented); every
 * expected tool is offered in the task kind and every field is in the RAG manifest; the pins name declared world roles; the
 * budgets follow the stated basis (the context budget constant, the tool count); the rubric criteria exist in the rubric; the live
 * lane is gated by the same budget switch as the benchmark and its runner file exists. What it does not do: call a model, warm a
 * cache, or grade an answer (quality is a person's score, A3 §14.4).
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import { AI_NATIVE_CONTEXT_BUDGET_TOKENS } from "../src/ai-native/context/context-ledger";
import { classifySendAction, toolOfferedInTask } from "../src/ai-native/gateway/policy";

const REPO = resolve(__dirname, "../../..");
const BENCH = resolve(REPO, "packages/contracts/ai-native/benchmark");
const EVALS = resolve(REPO, "packages/contracts/ai-native/evals");
const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

interface DrCase { id: string; intent: string; question: string; task_kind: string; expected_sources: Record<string, string[]>; expected_fields: string[];
  expected_absences: string[]; must_not_conclude: string }
interface QualificationCase extends DrCase { dr_case_id: string; a3_row: number; action_id: string; mode: string; pins: string[]; always_include: string[];
  grading: { min_expected_tools_called: number; side_effects: { max_experiments: number } };
  budget: { max_model_calls: number; max_tool_calls: number; max_input_tokens_per_call: number; max_input_tokens_total: number; max_output_tokens_total: number; max_wall_ms: number };
  rubric: { rubric_ref: string; criteria: string[] } }
interface Qualification { lanes: { validate: { command: string }; live: { requires_env: Record<string, string>; command: string; runner: string; refuses_runtime_labels: string[] } };
  world: { roles: Record<string, { ref_kind: string }> }; cases: QualificationCase[] }

const WORKLOAD = read<Qualification>(resolve(BENCH, "diagnostic-qualification.v1.json"));
const SCHEMA = read<object>(resolve(BENCH, "diagnostic-qualification.schema.v1.json"));
const DR = read<{ always_include: string[]; cases: DrCase[] }>(resolve(EVALS, "diagnostic-retrieval.v1.json"));
const RUBRIC = read<{ rubric_id: string; version: string; criteria: Array<{ id: string }> }>(resolve(EVALS, "review-rubric.v1.json"));
const MANIFEST = read<{ groups: Array<{ fields: Array<{ field_id: string }> }> }>(resolve(REPO, "upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json"));
const BENCH_WORKLOAD = read<{ lanes: { provider: { requires_env: Record<string, string> } } }>(resolve(BENCH, "workload.v1.json"));
/* A3 §8.6, the six rows in table order: the intent each row asks. */
const A3_ROWS = ["VERSION_IMPROVEMENT_WHY", "NO_FILL_CAUSE", "COST_VS_SIGNAL", "PARAMETER_SENSITIVITY", "PRIOR_ATTEMPTS", "DISCRIMINATING_NEXT_TEST"];
const ALL_FLAGS = { FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DRAFTS: "true" };

describe("A3-W2E · live qualification workload of the six A3 §8.6 questions (validate lane, no model call)", () => {
  it("is valid against its schema; one entry per A3 §8.6 row, in table order, one per DR case", () => {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    const validate = ajv.compile(SCHEMA);
    expect(validate(WORKLOAD), JSON.stringify(validate.errors)).toBe(true);
    expect(WORKLOAD.cases.map((c) => c.intent)).toEqual(A3_ROWS);
    expect(WORKLOAD.cases.map((c) => c.a3_row)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(WORKLOAD.cases.map((c) => c.dr_case_id).sort()).toEqual(DR.cases.map((c) => c.id).sort());
    expect(WORKLOAD.cases.map((c) => c.id)).toEqual(WORKLOAD.cases.map((c) => `QB-${c.dr_case_id}`));
    // A broken entry is refused: the schema is not a wildcard.
    for (const broken of [{ ...WORKLOAD.cases[0], extra: 1 }, { ...WORKLOAD.cases[0], budget: { ...WORKLOAD.cases[0].budget, cost: { ceiling: 0, expected_state_without_pricing: "UNKNOWN" } } },
      { ...WORKLOAD.cases[0], grading: { ...WORKLOAD.cases[0].grading, side_effects: { max_experiments: 0, max_approvals: 1, max_commands: 0 } } }]) {
      expect(validate({ ...WORKLOAD, cases: [broken, ...WORKLOAD.cases.slice(1)] }), JSON.stringify(broken).slice(0, 80)).toBe(false);
    }
  });

  it("copies each DR case verbatim (question, task kind, sources, fields, absences, must-not) and the always-include set", () => {
    for (const entry of WORKLOAD.cases) {
      const source = DR.cases.find((c) => c.id === entry.dr_case_id)!;
      expect({ intent: entry.intent, question: entry.question, task_kind: entry.task_kind, expected_sources: entry.expected_sources, expected_fields: entry.expected_fields,
        expected_absences: entry.expected_absences, must_not_conclude: entry.must_not_conclude }, entry.id).toEqual({ intent: source.intent, question: source.question,
        task_kind: source.task_kind, expected_sources: source.expected_sources, expected_fields: source.expected_fields, expected_absences: source.expected_absences,
        must_not_conclude: source.must_not_conclude });
      expect(entry.always_include, entry.id).toEqual(DR.always_include);
    }
  });

  it("every expected tool is offered in the entry's task kind, the send action maps to that kind, every field is in the RAG manifest", () => {
    const fields = new Set(MANIFEST.groups.flatMap((group) => group.fields.map((field) => field.field_id)));
    for (const entry of WORKLOAD.cases) {
      expect(classifySendAction(entry.action_id as never, ALL_FLAGS), entry.id).toEqual({ ok: true, kind: entry.task_kind });
      for (const tool of Object.keys(entry.expected_sources)) expect(toolOfferedInTask(entry.task_kind as never, tool), `${entry.id} ${tool}`).toBe(true);
      for (const field of entry.expected_fields) expect(fields.has(field), `${entry.id} ${field}`).toBe(true);
      expect(entry.grading.min_expected_tools_called).toBeLessThanOrEqual(Object.keys(entry.expected_sources).length);
      // Only the next-test question may leave a DRAFT plan behind; nothing is ever approved or dispatched.
      expect(entry.grading.side_effects.max_experiments, entry.id).toBe(entry.task_kind === "EXPERIMENT" ? 1 : 0);
    }
  });

  it("pins name declared world roles (an ALPHA first); budgets follow the stated basis; rubric criteria exist", () => {
    for (const entry of WORKLOAD.cases) {
      expect(entry.pins.every((pin) => pin in WORKLOAD.world.roles), entry.id).toBe(true);
      expect(WORKLOAD.world.roles[entry.pins[0]!]?.ref_kind, entry.id).toBe("ALPHA");
      const tools = Object.keys(entry.expected_sources).length;
      expect(entry.budget, entry.id).toMatchObject({ max_model_calls: tools + 2, max_tool_calls: 2 * tools, max_input_tokens_per_call: AI_NATIVE_CONTEXT_BUDGET_TOKENS,
        max_input_tokens_total: (tools + 2) * AI_NATIVE_CONTEXT_BUDGET_TOKENS });
      expect(entry.rubric.rubric_ref).toBe(`${RUBRIC.rubric_id}@${RUBRIC.version}`);
      for (const id of entry.rubric.criteria) expect(RUBRIC.criteria.map((c) => c.id), `${entry.id} ${id}`).toContain(id);
    }
    expect(Object.values(WORKLOAD.world.roles).filter((role) => role.ref_kind === "ALPHA")).toHaveLength(1);
  });

  it("the live lane is one command behind the benchmark's budget switch, refuses scripted runtimes, and names a runner that exists", () => {
    const live = WORKLOAD.lanes.live;
    expect(live.requires_env.AI_NATIVE_BENCH_BUDGET_APPROVED).toBe(BENCH_WORKLOAD.lanes.provider.requires_env.AI_NATIVE_BENCH_BUDGET_APPROVED);
    for (const [key, value] of Object.entries(live.requires_env)) if (value === "1") expect(live.command, key).toContain(`${key}=1`);
    expect(live.command).toContain("AI_NATIVE_QUALIFICATION_WORLD=");
    expect(live.command).toContain(live.runner.split("/").at(-1)!.replace(/\.real-spec\.ts$/, ""));
    expect(existsSync(resolve(REPO, live.runner)), live.runner).toBe(true);
    expect(live.refuses_runtime_labels).toEqual(expect.arrayContaining(["TEST_ADAPTER", "FIXTURE"]));
    const runner = readFileSync(resolve(REPO, live.runner), "utf8");
    expect(runner).toContain("diagnostic-qualification.v1.json"); // the runner reads this file, not a copy
    for (const key of Object.keys(live.requires_env)) expect(runner, key).toContain(key);
    expect(WORKLOAD.lanes.validate.command).toContain("ai-native-a3w2e-qualification.spec.ts");
  });
});
