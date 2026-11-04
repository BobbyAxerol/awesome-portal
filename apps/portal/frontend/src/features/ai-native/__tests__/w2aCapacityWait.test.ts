/**
 * W2A · U-R4 / permit (A3 §6.2, §6.3, §11.2) · the server's new wait reasons on 04. A command the dispatch permit
 * (or pacing) left READY because the workspace's compute is in use, its occupancy could not be read or was stale, or
 * the run's grant facts could not be read is a wait, never a failure and never the plain intent copy: 04 reads the
 * reason verbatim and says what it waits on; nothing is sent by itself (Retry dispatch asks the server again).
 */
import { describe, expect, it } from "vitest";

import { nodeView } from "../state/verifyBatch";
import { PACING_WAIT_NEXT, pacingWaitLine, pacingWaitNext, pacingWaitText, probePacingReason, utcTime } from "../state/verify";

const WAITS = ["COMPUTE_CAPACITY_HELD", "COMPUTE_OCCUPANCY_NOT_READABLE", "COMPUTE_OCCUPANCY_STALE", "AUTHORITY_FACTS_UNAVAILABLE"] as const;

describe("W2A · compute and authority waits are waits on 04", () => {
  it("a READY command with one of the reasons is a pacing wait (probe) and the waiting node view (batch)", () => {
    for (const reason of WAITS) {
      expect(probePacingReason({ state: "READY", reason_code: reason }), reason).toBe(reason);
      expect(nodeView({ state: "READY" } as never, { state: "READY", reason_code: reason }), reason).toBe("waiting");
    }
    expect(probePacingReason({ state: "FAILED_BEFORE_ADMISSION", reason_code: "COMPUTE_CAPACITY_HELD" })).toBeNull();
    expect(probePacingReason({ state: "READY", reason_code: "ACTOR_GENERATION_CHANGED" })).toBeNull();
  });

  it("the wait line names what it waits on, the code verbatim, nothing submitted", () => {
    expect(pacingWaitLine("COMPUTE_CAPACITY_HELD", null))
      .toBe("waiting · the workspace's compute was in use or another create was waiting for its turn · active run not published · COMPUTE_CAPACITY_HELD · nothing submitted");
    expect(pacingWaitLine("COMPUTE_OCCUPANCY_NOT_READABLE", { at: 1790000100000, active: [] }))
      .toBe(`waiting · the workspace's compute occupancy was not readable at ${utcTime(1790000100000)} · no active run listed · COMPUTE_OCCUPANCY_NOT_READABLE · nothing submitted`);
    expect(pacingWaitLine("COMPUTE_OCCUPANCY_STALE", null)).toContain("the workspace's compute occupancy read was too old");
    expect(pacingWaitLine("AUTHORITY_FACTS_UNAVAILABLE", null)).toContain("the batch's grant could not be checked");
    expect(pacingWaitNext("COMPUTE_CAPACITY_HELD")).toBe("Next: Retry dispatch once the workspace's compute is free → 05 Read");
    expect(pacingWaitText("x", "COMPUTE_CAPACITY_HELD")).toBe("Approved, not sent: x. Nothing is sent by itself; Retry dispatch asks the server again once the workspace's compute is free.");
    expect(pacingWaitNext("AUTHORITY_FACTS_UNAVAILABLE")).toBe("Next: Retry dispatch in a moment → 05 Read");
    // The S12 sentences are unchanged.
    expect(pacingWaitNext("PACING_RUN_ACTIVE")).toBe(PACING_WAIT_NEXT);
    expect(pacingWaitText("x", "PACING_RUN_ACTIVE")).toBe("Approved, not sent: x. Nothing is sent by itself; Retry dispatch asks the server again once that run has ended.");
    expect(pacingWaitLine("PACING_RUN_ACTIVE", null)).toBe("waiting · another run of yours was in flight · active run not published · PACING_RUN_ACTIVE · nothing submitted");
  });
});
