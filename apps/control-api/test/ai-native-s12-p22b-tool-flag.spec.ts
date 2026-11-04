/**
 * S12-P22B (QF-GW-37): which flag reaches `DENIED TOOL_NOT_ENABLED` on a
 * deployment, read through the scripted model and the real gateway. A v1
 * attempt records a subset that already lacks the flagged-off tool, so the
 * subset gate answers first; only a v0 attempt (context v1 off) reaches the
 * flag gate. `qe-p22b-tool-flag-off` runs this path on the cell.
 */

import { afterEach, describe, expect, it } from "vitest";

import { bootP3Cell, eventsOf, p3Actor, type P3Cell, type P3CellOptions } from "./ai-native-s12-p3.harness";

const RUN = "rrun_0a05000000000000000000000000beef";
const A = p3Actor("s12p22b", "ws_s12p22b");
const cells: P3Cell[] = [];
async function boot(flags: P3CellOptions["flags"]): Promise<P3Cell> {
  const cell = await bootP3Cell({ actors: [A], flags });
  cells.push(cell);
  return cell;
}
afterEach(async () => {
  while (cells.length > 0) await cells.pop()!.close();
});

async function readMore(cell: P3Cell) {
  const session = await cell.openSession(A);
  const sent = await cell.send(A, session, `scenario:read_more run=${RUN}`, {});
  expect(sent.status, sent.body.slice(0, 300)).toBe(202);
  await cell.drain();
  return eventsOf(await cell.activity(A, session), "tool.call.completed").map((event) => event.payload as unknown as Record<string, unknown>);
}

describe("QF-GW-37 · a tool whose flag is off", () => {
  it("context v1 off: research.read_run_progress is refused DENIED TOOL_NOT_ENABLED, no receipt, and the other reads still run", async () => {
    const calls = await readMore(await boot({ FEATURE_AI_NATIVE_CONTEXT_V1: "false" }));
    const refused = calls.find((call) => call.name === "research.read_run_progress");
    expect(refused).toMatchObject({ outcome: "DENIED", failure_code: "TOOL_NOT_ENABLED", operation_receipt_ref: null });
    expect(calls.filter((call) => call.failure_code === "TOOL_NOT_ENABLED").map((call) => call.name)).toEqual(["research.read_run_progress"]);
    expect(calls.some((call) => call.name === "research.read_capabilities" && call.outcome === "SUCCEEDED")).toBe(true);
  });

  it("context v1 on: the same kind of flag off is the subset gate's refusal, so it cannot show TOOL_NOT_ENABLED", async () => {
    const calls = await readMore(await boot({ FEATURE_AI_NATIVE_READOUT: "false" }));
    expect(calls.find((call) => call.name === "readouts.read")).toMatchObject({ outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_SUBSET" });
  });
});
