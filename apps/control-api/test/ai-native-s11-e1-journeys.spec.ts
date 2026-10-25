/**
 * S11-E1 (C3 leftover, A: §10.2) · journey C with the context v1 planner
 * composed in the in-process cell.
 *
 * Proves: with `FEATURE_AI_NATIVE_CONTEXT_V1` on the cell composes the
 * planner (packs, task tool subsets, compaction, ledger) on its memory
 * stores; journey C sends its analysis and experiment steps with the user
 * actions `analysis.request` / `experiment.request` (the server maps them to
 * task kinds, BR-94) and passes its gateway steps through the S8 test
 * adapter exactly as the ANX-01 variant does; every attempt it made carries
 * a v1 plan (instruction pack, task subset, context ledger); approval / run
 * and review stay BLOCKED on the offline smoke, never fabricated.
 */

import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { formatJourneys, runJourneys } from "./ai-native-journeys/journeys.harness";
import { loadManifest, offlineProbes, runSmoke } from "./ai-native-journeys/dev-cell-smoke.mjs";

function pythonOk(): boolean {
  try {
    execFileSync("python3", ["-I", "-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 3)"], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!pythonOk())("S11-E1 · journey C with context v1 on (Python ≥ 3.10)", () => {
  it("passes C1–C4 through the v1 planner with the analysis / experiment send actions; C5 / C6 stay BLOCKED Q_ACCESS", async () => {
    const smoke = await runSmoke({ manifest: loadManifest(), env: process.env, probes: offlineProbes() });
    const report = await runJourneys({ smoke, journeys: ["C"], contextV1: true });
    for (const line of formatJourneys(report)) process.stdout.write(`${line}\n`);
    expect(report.variant).toBe("CONTEXT_V1");
    expect(report.steps.map((step) => [step.id, step.verdict, step.label ?? step.blocked_class])).toEqual([
      ["C1", "PASS", "PASS · test adapter"], ["C2", "PASS", "PASS · test adapter"], ["C3", "PASS", "PASS"], ["C4", "PASS", "PASS · test adapter"],
      ["C5", "BLOCKED", "Q_ACCESS"], ["C6", "BLOCKED", "Q_ACCESS"]]);
    expect(report.summary.C).toEqual({ PASS: 4, FAIL: 0, BLOCKED: 2 });
    expect(report.context_v1).toEqual({ attempts: 3, v1_plans: 3, task_kinds: ["ANALYSIS", "CHAT", "EXPERIMENT"] });
  }, 180_000);
});
