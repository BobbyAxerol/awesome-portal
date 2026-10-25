/**
 * S11-C3 (A: §10.2) · the journeys harness, run once in process.
 *
 * Proves: journey A (no alpha, no model) passes end to end on the real
 * Python worker with its data step labelled `PASS · fixture`; journey B runs
 * source / pins in process and reports every live-cell step BLOCKED with
 * class Q_ACCESS and the exact smoke prerequisites that are not READY (the
 * smoke runs offline here, so nothing is reachable and nothing is
 * fabricated); journey C passes its gateway steps through the S8 test
 * adapter and blocks approval / run and review like B; a live step never
 * passes without a live answer: with an all-READY smoke and a cell caller
 * that answers 503, the live steps FAIL with the route recorded; a READY
 * smoke without a cell caller still blocks (CELL_CALL_NOT_SUPPLIED).
 * `AI_NATIVE_JOURNEYS_OUT=<file>` writes the report (default: nothing).
 */

import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { formatJourneys, runJourneys } from "./ai-native-journeys/journeys.harness";
import { loadManifest, offlineProbes, runSmoke, type SmokeReport } from "./ai-native-journeys/dev-cell-smoke.mjs";

function pythonOk(): boolean {
  try {
    execFileSync("python3", ["-I", "-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 3)"], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

const manifest = loadManifest();
/** The smoke as this machine answers it: environment flags, configuration only, no network (the offline default). */
const offlineSmoke = () => runSmoke({ manifest, env: process.env, probes: offlineProbes() });

function allReady(smoke: SmokeReport): SmokeReport {
  return { ...smoke, verdict: "READY", prerequisites: smoke.prerequisites.map((item) => ({ ...item, verdict: "READY", reason_code: null })) };
}

describe.skipIf(!pythonOk())("S11-C3 · journeys A / B / C in process (Python ≥ 3.10)", () => {
  it("runs the three journeys once: A passes, B blocks every live step Q_ACCESS with smoke ids, C passes its gateway steps", async () => {
    const smoke = await offlineSmoke();
    const report = await runJourneys({ smoke, out: process.env.AI_NATIVE_JOURNEYS_OUT ?? null });
    for (const line of formatJourneys(report)) process.stdout.write(`${line}\n`);
    const by = Object.fromEntries(report.steps.map((step) => [step.id, step]));

    expect(report.steps.filter((step) => step.journey === "A").map((step) => [step.id, step.verdict, step.label]))
      .toEqual([["A1", "PASS", "PASS · fixture"], ["A2", "PASS", "PASS"], ["A3", "PASS", "PASS"], ["A4", "PASS", "PASS"], ["A5", "PASS", "PASS"]]);

    expect([by.B1!.verdict, by.B1!.label]).toEqual(["PASS", "PASS"]);
    for (const id of ["B2", "B3", "B4", "B5", "B6", "B7", "B8"]) {
      const step = by[id]!;
      expect([step.verdict, step.blocked_class], id).toEqual(["BLOCKED", "Q_ACCESS"]);
      expect(step.blocked_by.length, id).toBeGreaterThan(0);
      expect(step.evidence, id).toEqual([]);
      const verdicts = new Map(smoke.prerequisites.map((item) => [item.id, item.verdict]));
      for (const blocker of step.blocked_by) {
        expect(step.requires, id).toContain(blocker.id);
        expect(verdicts.get(blocker.id), `${id} ${blocker.id}`).toBe(blocker.verdict);
        expect(blocker.verdict).not.toBe("READY");
      }
      expect(step.reason).toMatch(/^BLOCKED_Q_ACCESS: /);
    }

    expect(report.steps.filter((step) => step.journey === "C").map((step) => [step.id, step.verdict, step.label ?? step.blocked_class]))
      .toEqual([["C1", "PASS", "PASS · test adapter"], ["C2", "PASS", "PASS · test adapter"], ["C3", "PASS", "PASS"], ["C4", "PASS", "PASS · test adapter"],
        ["C4P", "PASS", "PASS · test adapter"], ["C4R", "PASS", "PASS · fixture"], ["C5F", "PASS", "PASS · fixture"], /* S11-K2 (A: 10.5) */
        ["C5", "BLOCKED", "Q_ACCESS"], ["C6F", "PASS", "PASS · fixture"] /* S11-K2 (A: 10.5) */, ["C6", "BLOCKED", "Q_ACCESS"]]);
    expect(report.summary).toEqual({ A: { PASS: 5, FAIL: 0, BLOCKED: 0 }, B: { PASS: 1, FAIL: 0, BLOCKED: 7 }, C: { PASS: 8, FAIL: 0, BLOCKED: 2 } }); // S11-K2: C PASS 4 → 8
    expect(report.smoke.mode).toBe("OFFLINE");
  }, 180_000);

  it("never passes a live step without a live answer: all-READY smoke + a cell caller answering 503 → FAIL with the route; no caller → BLOCKED", async () => {
    const ready = allReady(await offlineSmoke());
    const calls: string[] = [];
    const failing = await runJourneys({ smoke: ready, journeys: ["B"], cellCall: async (method, path) => {
      calls.push(`${method} ${path}`);
      return { status: 503, body: "{}", json: <T>() => ({}) as T };
    } });
    const by = Object.fromEntries(failing.steps.map((step) => [step.id, step]));
    expect(by.B1!.verdict).toBe("PASS");
    expect([by.B2!.verdict, by.B2!.evidence]).toEqual(["FAIL", [{ route: "POST /authoring/validations", status: 503 }]]);
    expect(by.B2!.reason).toBe("validation answered 503");
    for (const id of ["B3", "B4", "B5", "B6", "B7", "B8"]) expect([by[id]!.verdict, by[id]!.blocked_class], id).toEqual(["BLOCKED", "DEPENDENCY"]);
    expect(calls).toEqual(["POST /authoring/validations"]);
    const noCaller = await runJourneys({ smoke: ready, journeys: ["B"] });
    expect(noCaller.steps.find((step) => step.id === "B2")).toMatchObject({ verdict: "BLOCKED", blocked_class: "Q_ACCESS",
      reason: expect.stringContaining("CELL_CALL_NOT_SUPPLIED") });
  }, 60_000);
});
