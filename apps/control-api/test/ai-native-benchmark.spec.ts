/**
 * S8-D1 · cost / RAG benchmark on the fixture lane (DX-249, H:1200-1219,
 * HF-V11-23, -25, -26, -27, -29 harness half; HF-V11-24 / -28 real NOT_RUN).
 *
 * Proves: the workload is schema-valid, covers the 8 groups of H:1208-1215
 * with ≥ 2 cases each, declares its cohorts before any run and copies every
 * expected ref / absence from the RAG manifest evaluation case it names;
 * every case runs green and deterministic on the FixtureBridge behind the
 * S8 validating boundary (real gateway, compiler, usage consumer and usage
 * v2, B2's materializer when present); every invariant fails on a control
 * record; lane `provider` is NOT_RUN with its reason; the result document is
 * written only with AI_NATIVE_BENCH_WRITE=1 and never claims savings.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { beforeAll, describe, expect, it, vi } from "vitest";

// S8-D1-F1: deterministic server ids (a counter in the ids alphabet) so the committed results/fixture.json is byte-stable.
vi.mock("../src/ai-native/ids", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/ai-native/ids")>();
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let next = 0;
  return {
    ...actual,
    newAiNativeId: (prefix: string) => {
      let n = next++;
      let body = "";
      for (let i = 0; i < 20; i += 1, n = Math.floor(n / 32)) body = alphabet[n % 32] + body;
      return `${prefix}_${body}`;
    },
  };
});

import type { UsageReceiptV1 } from "../src/ai-native/bridge/contract";
import { AiNativeUsageMetricSchema, AiNativeUsageCostSchema } from "../src/ai-native/session.contract";
import {
  type BenchmarkResult,
  cacheRejectContinues,
  cacheSupportedProfiles,
  type CaseRecord,
  evaluateRefs,
  INVARIANTS,
  loadTranscript,
  loadWorkload,
  manifestCase,
  maybeWriteResult,
  paddingFlags,
  providerLane,
  RESULT_PATH, // S8-D1-F1
  runCase,
  runWorkload,
  WORKLOAD_SCHEMA_PATH,
  type WorkloadCase,
} from "./ai-native-benchmark.harness";

const { workload, sha256 } = loadWorkload();
/** The IMPL generator lives outside the branch (tmp/ai-native-impl); the generator test runs where it is present. */
const IMPL_DIR = process.env.AI_NATIVE_IMPL_DIR ?? resolve(__dirname, "../../../tmp/ai-native-impl");
const GENERATOR = join(IMPL_DIR, "tools/gen_cost_benchmark.py");
const byId = (id: string): WorkloadCase => workload.cases.find((c) => c.id === id)!;

describe("AI Native S8-D1 · benchmark workload (DX-249)", () => {
  it("is valid against workload.schema.v1.json and covers the 8 groups of H:1208-1215 with at least 2 cases each", () => {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    const validate = ajv.compile(JSON.parse(readFileSync(WORKLOAD_SCHEMA_PATH, "utf8")));
    expect(validate(workload), JSON.stringify(validate.errors)).toBe(true);
    expect(workload.groups.map((group) => group.handoff)).toEqual(["H:1208", "H:1209", "H:1210", "H:1211", "H:1212", "H:1213", "H:1214", "H:1215"]);
    for (const group of workload.groups) expect(workload.cases.filter((c) => c.group === group.id).length, group.id).toBeGreaterThanOrEqual(2);
    expect(new Set(workload.cases.map((c) => c.id)).size).toBe(workload.cases.length);
    expect(workload.lanes.provider).toMatchObject({ requires_env: { AI_NATIVE_BENCH_BRIDGE: "provider", AI_NATIVE_BENCH_BUDGET_APPROVED: "1" }, default_state: "NOT_RUN" });
  });

  it("copies expected refs and absences from the manifest evaluation case it names (never invented); counter-evidence is a subset", () => {
    const rag = workload.cases.filter((c) => c.manifest_case_id !== null);
    expect(rag.length).toBeGreaterThanOrEqual(5);
    for (const c of workload.cases) {
      if (c.manifest_case_id === null) {
        expect([c.expected_refs, c.expected_absences, c.counter_evidence_refs], c.id).toEqual([[], [], []]);
        continue;
      }
      const source = manifestCase(c.manifest_case_id);
      expect(source, c.id).not.toBeNull();
      expect(c.expected_refs, c.id).toEqual(source!.expected_refs);
      expect(c.expected_absences, c.id).toEqual(source!.expected_absence ?? []);
      expect(c.counter_evidence_refs.length, c.id).toBeGreaterThan(0);
      expect(c.counter_evidence_refs.every((ref) => c.expected_refs.includes(ref)), c.id).toBe(true);
      expect(c.checks).toContain("COUNTER_EVIDENCE_KEPT");
    }
  });

  it("declares cohorts before any run: WARM_REPEAT names tagged send steps of existing cases; CACHE_CAPABLE follows the capability fixture", () => {
    for (const member of workload.cohorts.WARM_REPEAT.members) {
      const [id, tag] = member.split(":");
      expect(byId(id)?.steps.some((step) => step.op === "send" && step.tag === tag), member).toBe(true);
    }
    expect(cacheSupportedProfiles()).toEqual(["profile_test_adapter_a"]);
    for (const c of workload.cases) expect(c.cohorts[0], c.id).toBe("WHOLE");
  });
});

describe("AI Native S8-D1 · benchmark harness on the fixture lane", () => {
  let result: BenchmarkResult;
  beforeAll(async () => {
    result = await runWorkload({ env: process.env });
    const wrote = maybeWriteResult(result, process.env);
    expect(wrote).toBe(process.env.AI_NATIVE_BENCH_WRITE === "1");
  }, 120_000);

  it("runs every workload case green and deterministic across its repeats; lane fixture PASS, TEST_ADAPTER, FIXTURE_NOT_EVIDENCE", () => {
    expect(result.workload).toMatchObject({ id: workload.workload_id, sha256, cases: workload.cases.length, groups: 8 });
    const failed = result.cases.filter((row) => row.status !== "PASS").map((row) => `${row.case_id}: ${JSON.stringify(row.checks.filter((check) => !check.pass))} deterministic ${row.deterministic}`);
    expect(failed).toEqual([]);
    expect(result.lanes.fixture).toMatchObject({ state: "PASS", runtime_label: "TEST_ADAPTER", pricing: "ABSENT · PRICING_NOT_CONFIGURED" });
    expect(result.evidence).toBe("FIXTURE_NOT_EVIDENCE");
    for (const row of result.cases) expect(row).toMatchObject({ lane: "fixture", runtime_label: "TEST_ADAPTER", evidence: "FIXTURE_NOT_EVIDENCE" });
    expect(result.invariants.every((row) => row.pass)).toBe(true);
    expect(result.invariants.map((row) => row.id)).toEqual(["CACHE_OPTION_REJECTED_CONTINUES", "COUNTER_EVIDENCE_KEPT", "NO_CONTEXT_PADDING", "NO_WARMUP", "PREFIX_STABLE",
      "SCOPE_NO_REUSE", "TOOL_ONCE", "UNKNOWN_NEVER_ZERO", "USAGE_REPLAY_ONCE"]);
  });

  it("records the DX-249 fields per case: model calls, tool rounds, receipts, usage, prefix facts, compaction, refs, latency labelled FIXTURE_LATENCY", () => {
    const reconnect = result.cases.find((row) => row.case_id === "BM-MTC-01")!;
    expect(reconnect).toMatchObject({ model_calls: 2, tool_rounds: 1, tool_runs: 1, tool_calls: 1, receipts: 3, facts_rows: 3, resumes: 1,
      usage: { availability: "REPORTED", counters: { input_total_tokens: 2950, output_tokens: 78 } } });
    const followUp = result.cases.find((row) => row.case_id === "BM-FUP-01")!;
    expect(followUp.attempts.map((attempt) => attempt.prefix_change)).toEqual(["FIRST_ATTEMPT", "NONE"]);
    expect(followUp.attempts[0].prefix_fingerprint).toBe(followUp.attempts[1].prefix_fingerprint);
    expect(followUp.refs).toMatchObject({ kind: "RETRIEVAL", expected: 7, resolved: 7, counter_evidence_missing: [] });
    expect(result.cases.find((row) => row.case_id === "BM-MTC-02")!.attempts.every((attempt) => attempt.compaction)).toBe(true);
    for (const row of result.cases) {
      expect(Number.isInteger(row.fixture_latency_ms)).toBe(true);
      expect(AiNativeUsageCostSchema.safeParse(row.cost).success).toBe(true);
      for (const metric of Object.values(row.metrics)) expect(AiNativeUsageMetricSchema.safeParse(metric).success).toBe(true);
    }
    expect(result.metric_definitions.fixture_latency_ms).toContain("FIXTURE_LATENCY");
  });

  it("prefix: stable across a same-pack follow-up, changed with its reason after a source, tool subset or compaction change", () => {
    const changes = (id: string) => result.cases.find((row) => row.case_id === id)!.attempts.map((attempt) => attempt.prefix_change);
    expect(changes("BM-SRC-01")).toEqual(["FIRST_ATTEMPT", "REFERENCE_DATA"]);
    expect(changes("BM-SRC-02")).toEqual(["FIRST_ATTEMPT", "TOOL_SUBSET"]);
    expect(changes("BM-SRC-03")).toEqual(["FIRST_ATTEMPT", "COMPACTION"]);
    expect(changes("BM-CWE-01")).toEqual(["FIRST_ATTEMPT", "NONE"]);
  });

  it("unknown never 0: usage not reported keeps counters, cost and rates unknown; the chat still completes", () => {
    const row = result.cases.find((item) => item.case_id === "BM-NCR-02")!;
    expect(row.task_states).toEqual(["COMPLETED"]);
    expect(row.usage).toEqual({ availability: "NOT_REPORTED", counters: { ordinary_input_tokens: null, cache_read_input_tokens: null, cache_write_input_tokens: null,
      input_total_tokens: null, output_tokens: null } });
    expect(row.cost).toMatchObject({ state: "UNKNOWN", amount: null, reason: "PRICING_NOT_CONFIGURED" });
    expect(row.metrics).toEqual({ token_cache_read_rate: { state: "UNKNOWN", numerator: null, denominator: null },
      request_cache_hit_rate: { state: "UNKNOWN", numerator: null, denominator: null }, usage_observability: { state: "MEASURED", numerator: 0, denominator: 1 } });
    expect(result.cohorts.WHOLE.measured_tokens.input_total).toBeNull();
    expect(result.cohorts.WARM_REPEAT).toMatchObject({ requests: 2, cases: ["BM-CWE-01", "BM-FUP-02"], measured_tokens: { input_total: 17200, cache_read: 16400 },
      metrics: { token_cache_read_rate: { state: "MEASURED", numerator: 16400, denominator: 17200 } } });
  });

  it("cohorts: declared CACHE_CAPABLE cases are answered by a cache SUPPORTED profile (bound per attempt)", () => {
    for (const row of result.cases) {
      const declared = byId(row.case_id).cohorts.includes("CACHE_CAPABLE");
      expect(declared, row.case_id).toBe(row.attempts.every((attempt) => attempt.binding_actor !== null));
    }
    expect(result.cohorts.CACHE_CAPABLE.requests).toBe(result.cohorts.WHOLE.requests);
  });

  it("B2's materializer, when present, materializes every started turn in-process (outcome and counts only)", () => {
    for (const row of result.cases) {
      if (row.materializer === "NOT_PRESENT") expect(row.materializations).toEqual([]);
      else expect(row.materializations.every((outcome) => outcome.startsWith("OK ")), `${row.case_id} ${row.materializations.join(" | ")}`).toBe(true);
    }
  });

  it("lane provider is skipped NOT_RUN with its reason; the result never claims savings and never prices without a snapshot", () => {
    expect(result.lanes.provider).toEqual({ state: "NOT_RUN", reason: providerLane(process.env).reason, gap: "BR-10" });
    expect(providerLane({})).toMatchObject({ state: "NOT_RUN", reason: "BENCH_BRIDGE_NOT_PROVIDER" });
    expect(providerLane({ AI_NATIVE_BENCH_BRIDGE: "provider" })).toMatchObject({ state: "NOT_RUN", reason: "BUDGET_NOT_APPROVED" });
    expect(providerLane({ AI_NATIVE_BENCH_BRIDGE: "provider", AI_NATIVE_BENCH_BUDGET_APPROVED: "1" })).toMatchObject({ state: "NOT_RUN", reason: "ADAPTER_NOT_REGISTERED" });
    const text = JSON.stringify(result);
    expect(text).not.toContain(["PASS", "SAVINGS"].join("_"));
    expect(text).not.toMatch(/"amount":"0(\.0+)?"/);
    expect(maybeWriteResult(result, {})).toBe(false);
  });

  // S8-D1-F1: results/fixture.json is committed; it must equal this run byte for byte (deterministic ids + fixture clock).
  it("the committed results/fixture.json is this run, byte for byte", () => {
    if (process.env.AI_NATIVE_BENCH_WRITE === "1") return;
    expect(readFileSync(RESULT_PATH, "utf8")).toBe(`${JSON.stringify(result, null, 2)}\n`);
  });

  it.skipIf(!existsSync(GENERATOR))("gen_cost_benchmark.py: idempotent output, every real cell NOT_RUN · BR-10, verdicts NOT_MEASURED, no savings claim", () => {
    const dir = mkdtempSync(join(tmpdir(), "an-bench-"));
    try {
      const resultPath = join(dir, "fixture.json");
      writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
      const run = (out: string, check = false) => spawnSync("python3", ["-I", GENERATOR, "--repo", resolve(__dirname, "../../.."), "--result", resultPath, "--out", out, ...(check ? ["--check"] : [])],
        { encoding: "utf8" });
      expect(run(join(dir, "a.md")).status).toBe(0);
      expect(run(join(dir, "b.md")).status).toBe(0);
      expect(run(join(dir, "a.md"), true).status).toBe(0);
      const text = readFileSync(join(dir, "a.md"), "utf8");
      expect(readFileSync(join(dir, "b.md"), "utf8")).toBe(text);
      expect(text).toContain("PROPOSED · FIXTURE ONLY");
      expect(text).not.toMatch(/SAVINGS/);
      const realColumns = text.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| ---"));
      expect(realColumns.filter((line) => /NOT_RUN · BR-10/.test(line)).length).toBeGreaterThan(30);
      expect(text.match(/\| NOT_MEASURED \|/g)?.length).toBe(5);
      writeFileSync(join(dir, "a.md"), `${text}drift\n`);
      expect(run(join(dir, "a.md"), true).status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("AI Native S8-D1 · every invariant fails on a control record", () => {
  const records = new Map<string, CaseRecord>();
  beforeAll(async () => {
    for (const id of ["BM-FUP-01", "BM-MTC-01", "BM-SCP-01", "BM-NCR-03", "BM-NCR-02", "BM-FUP-02"]) records.set(id, await runCase(byId(id)));
  }, 60_000);
  const copy = (id: string): CaseRecord => structuredClone(records.get(id)!);

  it("TOOL_ONCE: a tool that ran twice for one call", () => {
    expect(INVARIANTS.TOOL_ONCE(copy("BM-MTC-01")).pass).toBe(true);
    expect(INVARIANTS.TOOL_ONCE({ ...copy("BM-MTC-01"), tool_runs: 2 }).pass).toBe(false);
  });

  it("USAGE_REPLAY_ONCE: summing every usage.updated of the reconnect transcript gives 6250, not 2950; a duplicated receipt or facts row fails", () => {
    const naive = loadTranscript("transcript_reconnect").filter((item) => item.type === "usage.updated")
      .reduce((sum, item) => sum + ((item.payload as { receipt: UsageReceiptV1 }).receipt.quantities.input_total_tokens ?? 0), 0);
    expect(naive).toBe(6250);
    expect(copy("BM-MTC-01").usage.counters.input_total_tokens).toBe(2950);
    expect(INVARIANTS.USAGE_REPLAY_ONCE(copy("BM-MTC-01")).pass).toBe(true);
    expect(INVARIANTS.USAGE_REPLAY_ONCE({ ...copy("BM-MTC-01"), receipt_keys_unique: false }).pass).toBe(false);
    expect(INVARIANTS.USAGE_REPLAY_ONCE({ ...copy("BM-MTC-01"), facts_rows: 4 }).pass).toBe(false);
  });

  it("UNKNOWN_NEVER_ZERO: an unknown cost shown as 0, an unknown rate with numbers, a rate over a zero denominator, an unknown total as 0", () => {
    const base = copy("BM-NCR-02");
    expect(INVARIANTS.UNKNOWN_NEVER_ZERO(base).pass).toBe(true);
    expect(INVARIANTS.UNKNOWN_NEVER_ZERO({ ...base, cost: { ...base.cost, amount: "0" } }).pass).toBe(false);
    expect(INVARIANTS.UNKNOWN_NEVER_ZERO({ ...base, metrics: { ...base.metrics, token_cache_read_rate: { state: "UNKNOWN", numerator: 0, denominator: 0 } } }).pass).toBe(false);
    expect(INVARIANTS.UNKNOWN_NEVER_ZERO({ ...base, metrics: { ...base.metrics, usage_observability: { state: "MEASURED", numerator: 0, denominator: 0 } } }).pass).toBe(false);
    expect(INVARIANTS.UNKNOWN_NEVER_ZERO({ ...base, usage: { availability: "NOT_REPORTED", counters: { ...base.usage.counters, input_total_tokens: 0 } } }).pass).toBe(false);
  });

  it("PREFIX_STABLE: a changed fingerprint labelled NONE, an unchanged one labelled with a change", () => {
    const base = copy("BM-FUP-01");
    expect(INVARIANTS.PREFIX_STABLE(base).pass).toBe(true);
    const moved = copy("BM-FUP-01");
    moved.attempts[1].prefix_fingerprint = "sha256:0000000000000000";
    expect(INVARIANTS.PREFIX_STABLE(moved).pass).toBe(false);
    const relabelled = copy("BM-FUP-01");
    relabelled.attempts[1].prefix_change = "REFERENCE_DATA";
    expect(INVARIANTS.PREFIX_STABLE(relabelled).pass).toBe(false);
  });

  it("SCOPE_NO_REUSE: user B's attempt bound to user A, or one capability read serving two scopes", () => {
    const base = copy("BM-SCP-01");
    expect(base.attempts.map((attempt) => attempt.binding_actor)).toEqual(["usr_bench_a", "usr_bench_b"]);
    expect(INVARIANTS.SCOPE_NO_REUSE(base).pass).toBe(true);
    const reused = copy("BM-SCP-01");
    reused.attempts[1].binding_actor = "usr_bench_a";
    expect(INVARIANTS.SCOPE_NO_REUSE(reused).pass).toBe(false);
    expect(INVARIANTS.SCOPE_NO_REUSE({ ...copy("BM-SCP-01"), capability_reads: 1 }).pass).toBe(false);
    expect(base.usage_read_isolated).toBe(true);
  });

  it("NO_WARMUP: a bridge turn started without a persisted attempt (a warm-up or ping)", () => {
    expect(INVARIANTS.NO_WARMUP(copy("BM-FUP-01")).pass).toBe(true);
    expect(INVARIANTS.NO_WARMUP({ ...copy("BM-FUP-01"), start_turns_unknown_attempt: 1 }).pass).toBe(false);
    expect(INVARIANTS.NO_WARMUP({ ...copy("BM-FUP-01"), started_turns: 3 }).pass).toBe(false);
  });

  it("NO_CONTEXT_PADDING (HF-V11-27, heuristic): the stable reference estimate grows with the same refs → CONTEXT_PADDING_SUSPECT", () => {
    const base = copy("BM-FUP-01");
    expect(paddingFlags(base.attempts)).toEqual([]);
    base.attempts[1].reference_estimate += 4_000;
    expect(paddingFlags(base.attempts)).toEqual(["CONTEXT_PADDING_SUSPECT:s1#2"]);
    expect(INVARIANTS.NO_CONTEXT_PADDING({ ...base, padding_flags: paddingFlags(base.attempts) }).pass).toBe(false);
    // A new ref with a larger estimate is not padding.
    const grown = copy("BM-FUP-01");
    grown.attempts[1].reference_estimate += 4_000;
    grown.attempts[1].reference_refs = [...grown.attempts[1].reference_refs, "run:new"];
    expect(paddingFlags(grown.attempts)).toEqual([]);
  });

  it("COUNTER_EVIDENCE_KEPT (HF-V11-29): every RAG case fails when its pack drops the counter-evidence refs", () => {
    for (const c of workload.cases.filter((item) => item.manifest_case_id !== null)) {
      expect(evaluateRefs(c).counter_evidence_missing, c.id).toEqual([]);
      const dropped = evaluateRefs(c, "WITHOUT_COUNTER_EVIDENCE");
      expect(dropped.counter_evidence_missing, c.id).toEqual(c.counter_evidence_refs);
      expect(INVARIANTS.COUNTER_EVIDENCE_KEPT({ ...copy("BM-FUP-02"), refs: dropped }).pass, c.id).toBe(false);
    }
  });

  it("CACHE_OPTION_REJECTED_CONTINUES: a retry or a failed task after a rejected cache option", () => {
    const base = copy("BM-NCR-03");
    expect(cacheRejectContinues(base).pass).toBe(true);
    expect(cacheRejectContinues({ ...base, task_states: ["FAILED"] }).pass).toBe(false);
    expect(cacheRejectContinues({ ...base, attempts: [...base.attempts, { ...base.attempts[0], cache_outcomes: ["NO_READ_NO_WRITE"] }] }).pass).toBe(false);
    expect(cacheRejectContinues({ ...base, bridge_calls: { ...base.bridge_calls, resumeTurn: 1 } }).pass).toBe(false);
  });
});
