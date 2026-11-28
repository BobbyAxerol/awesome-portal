/**
 * A3-H · A3 §14.2: the seven conformance ids that leaned on the adapter's own statement (S03, S09, S12, S13, S14, S15, O2; DX-418)
 * now carry host-observable checks of the same facts, and those checks are not the adapter's word.
 *
 * - Every check says its basis: HOST (gateway verdict, stored row, stored event order, stored plan) or ADAPTER_STATEMENT (what the
 *   test adapter recorded). Each of the seven ids passes with at least one HOST check per adapter statement it makes.
 * - Independence: the scenario runs on a backend whose stored view is altered after the run (a duplicated receipt, an answer that
 *   was never given, a reversed order, a continuation that never happened, a lost plan, a doubled usage revision). The adapter's
 *   statements still pass; the HOST check of that fact fails, and so does the scenario.
 * What stays an adapter statement here (native transport only): the model's own receipt of an answer or a result, the resume
 * count, the pull bytes. For a native provider those are NOT_RUN in the bridge lane (smoke runner, `NOT_RUN_SCRIPTED`).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { BRIDGE_CONTRACT_VERSION } from "../src/ai-native/bridge/contract";
import { PROVIDER_KIT_EXIT_CODES, PROVIDER_KIT_REGISTRATION } from "../src/ai-native/provider/conformance/kit";
import { main as smokeMain, SMOKE_EXIT } from "../src/ai-native/provider/conformance/smoke.cli";

import { conformanceHarness, type ConformanceStateView } from "../src/ai-native/provider/conformance/harness";
import { runProviderSmoke, type ScenarioHarness } from "../src/ai-native/provider/conformance/scenarios";

const SEVEN = ["S03_QUESTION_REPLY_CONTINUATION", "S09_STREAM_CUT_BEFORE_AND_AFTER_TOOL", "S12_USAGE_PARTIAL_CUMULATIVE", "S13_COMPACTION_AND_REVIEW_REQUESTS",
  "S14_USER_REVOKED", "S15_LATE_RESPONSE", "O2_RECEIPT_BEFORE_DEPENDENT_WORK"] as const;

/** A harness whose stored view is altered by `alter` once the scenario is past its sends (each view read after the run sees it). */
function tampered(alter: (view: ConformanceStateView) => ConformanceStateView) {
  return (options: Parameters<typeof conformanceHarness>[0]): ScenarioHarness => {
    const h = conformanceHarness(options);
    const view = h.view;
    return { ...h, view: async () => alter(await view()) };
  };
}

describe("A3-H · §14.2 host-observable checks on the seven ids", () => {
  it("every check names its basis; each of the seven passes with host checks beside its adapter statements", async () => {
    const summary = await runProviderSmoke({ only: [...SEVEN] });
    expect(summary.results.map((row) => [row.id, row.status])).toEqual(SEVEN.map((id) => [id, "PASS"]));
    for (const row of summary.results) {
      for (const check of row.checks) expect(["HOST", "ADAPTER_STATEMENT"], `${row.id} ${check.name}`).toContain(check.basis);
      const host = row.checks.filter((check) => check.basis === "HOST" && check.name.startsWith("host:"));
      expect(host.length, row.id).toBeGreaterThanOrEqual(1);
    }
    // Ids outside the seven are unchanged in kind: their checks are HOST unless they read the adapter (S02 does, and is not one of the seven).
    const all = await runProviderSmoke({ only: ["S01_TEXT_STREAMING", "O3_PROVIDER_RETRY_NEVER_RERUNS"] });
    for (const row of all.results) expect(row.checks.every((check) => check.basis === "HOST"), row.id).toBe(true);
  }, 120_000);

  const faults: Array<[string, (view: ConformanceStateView) => ConformanceStateView, RegExp]> = [
    ["S03_QUESTION_REPLY_CONTINUATION", (view) => ({ ...view, checkpoints: view.checkpoints.filter((row) => (row.payload as { phase?: string }).phase !== "ANSWERED") }), /host: one ANSWERED interaction checkpoint/],
    ["S09_STREAM_CUT_BEFORE_AND_AFTER_TOOL", (view) => ({ ...view, checkpoints: [...view.checkpoints, ...view.checkpoints.filter((row) => row.kind === "TOOL_RESULT" && row.tool_call_id === "tc_cut_02")] }),
      /host: one TOOL_REQUEST and one TOOL_RESULT checkpoint per call/],
    ["S12_USAGE_PARTIAL_CUMULATIVE", (view) => ({ ...view, usage: view.usage.length > 0 ? [...view.usage, view.usage.at(-1)!] : view.usage }), /host: usage revisions are unique and increasing/],
    ["S13_COMPACTION_AND_REVIEW_REQUESTS", (view) => ({ ...view, plan_block_refs: Object.fromEntries(Object.entries(view.plan_block_refs ?? {}).map(([id, refs]) => [id, refs.filter((ref) => !ref.startsWith("compaction:"))])) }),
      /host: a stored delivery plan names the compaction checkpoint/],
    ["S14_USER_REVOKED", (view) => ({ ...view, events: view.events.flatMap((row) => (row.type === "turn.cancelled" ? [{ type: "turn.started", payload: { continuation_of: "TOOL_RESULTS" } }, row] : [row])) }),
      /host: the refused call is followed by turn.cancelled/],
    ["S15_LATE_RESPONSE", (view) => ({ ...view, events: [...view.events, { type: "interaction.answered", payload: {} }] }), /host: no interaction.answered event/],
    ["O2_RECEIPT_BEFORE_DEPENDENT_WORK", (view) => ({ ...view, checkpoints: [...view.checkpoints].reverse() }), /host: TOOL_REQUEST is stored before TOOL_RESULT/],
  ];

  for (const [id, alter, failing] of faults) {
    it(`${id}: an altered stored fact fails the host check while the adapter's statements still pass`, async () => {
      const summary = await runProviderSmoke({ only: [id], harness: tampered(alter) });
      const row = summary.results[0]!;
      expect(row.status, row.reason ?? "").toBe("FAIL");
      expect(row.checks.filter((check) => !check.ok).map((check) => check.name).some((name) => failing.test(name)), JSON.stringify(row.checks.filter((check) => !check.ok))).toBe(true);
      expect(row.checks.filter((check) => check.basis === "ADAPTER_STATEMENT").every((check) => check.ok)).toBe(true);
    }, 60_000);
  }
});

describe("A3-H · §14.3 the smoke kit as data (--kit)", () => {
  async function kitOf(argv: string[]) {
    const writes: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; });
    try {
      const code = await smokeMain(argv, {});
      return { code, kit: JSON.parse(writes.filter((chunk) => chunk.startsWith("{")).at(-1) ?? "null") as Record<string, any> };
    } finally {
      spy.mockRestore();
    }
  }

  it("--kit names entry point, contract version, examples, registration, callbacks, switches, commands and exit codes, and runs nothing", async () => {
    const { code, kit } = await kitOf(["--kit"]);
    expect(code).toBe(SMOKE_EXIT.OK);
    expect(kit.schema_version).toBe("ai_native.provider_kit.v1");
    expect(kit.contract.version).toBe(BRIDGE_CONTRACT_VERSION);
    expect(kit.contract.orchestration).toMatchObject({ exchange_loop_mode: "STEPWISE_CONTINUATION" });
    expect(kit.examples.files).toEqual(expect.arrayContaining(["transcript_read_tool.json", "capabilities.json", "transcript_auth_revoked.json"]));
    expect(Object.keys(kit.exit_codes).map(Number).sort()).toEqual(Object.values(SMOKE_EXIT).sort());
    expect(kit.exit_codes).toEqual(JSON.parse(JSON.stringify(PROVIDER_KIT_EXIT_CODES)));
    // The registration hunk is the one the tokens file documents (the module's registration point).
    const tokens = readFileSync(resolve(__dirname, "../src/ai-native/provider/provider.tokens.ts"), "utf8");
    expect(tokens).toContain(PROVIDER_KIT_REGISTRATION[0]);
    expect(readFileSync(resolve(__dirname, "../src/ai-native/ai-native.module.ts"), "utf8")).toContain("export const AI_NATIVE_PROVIDERS: Provider[]");
    expect(kit.scenarios).toHaveLength(18);
    expect(kit.scenarios.every((row: { host_checks?: unknown }) => row.host_checks === undefined)).toBe(true);
    expect(kit.scenarios.filter((row: { bridge_lane: string }) => row.bridge_lane === "RUNS_UNSCRIPTED_CHECKS").map((row: { id: string }) => row.id)).toEqual(["S01_TEXT_STREAMING", "S10_STOP"]);
  });

  it("--kit=receipts lists, per id, the host checks and the adapter statements; each of the seven has host receipts", async () => {
    const { code, kit } = await kitOf(["--kit=receipts"]);
    expect(code).toBe(SMOKE_EXIT.OK);
    for (const id of SEVEN) {
      const row = kit.scenarios.find((item: { id: string }) => item.id === id);
      expect(row.host_checks.some((name: string) => name.startsWith("host:")), id).toBe(true);
      // S12 makes no adapter statement in process (its usage is read from the stored receipts); on the cell the kit-map read the cut through bridge_probe.
      if (id !== "S12_USAGE_PARTIAL_CUMULATIVE") expect(row.adapter_statements.length, id).toBeGreaterThan(0);
    }
  }, 120_000);
});

describe("A3 (closing) · the smoke runner's stdout is the document alone", () => {
  it.each([[["--json"]], [["--kit=receipts"]]])("%j: stdout parses as one JSON document; Nest log lines go to stderr", async (argv) => {
    const writes: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; });
    try {
      expect(await smokeMain(argv, {})).toBe(SMOKE_EXIT.OK);
    } finally {
      spy.mockRestore();
    }
    expect(() => JSON.parse(writes.join(""))).not.toThrow();
  }, 120_000);

  it("--json on the bridge lane with no module: the loader's line is a note inside the document", async () => {
    const writes: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; });
    try {
      expect(await smokeMain(["--json", "--allow-not-run"], { AI_NATIVE_SMOKE_ADAPTER: "bridge", AI_NATIVE_SMOKE_BRIDGE_MODULE: "/nonexistent/a3-closing-bridge.js" })).toBe(SMOKE_EXIT.OK);
    } finally {
      spy.mockRestore();
    }
    const document = JSON.parse(writes.join("")) as { lane: string; notes?: string[] };
    expect(document.lane).toBe("BRIDGE");
    expect(document.notes?.[0]).toContain("bridge module not loadable");
  }, 120_000);
});
