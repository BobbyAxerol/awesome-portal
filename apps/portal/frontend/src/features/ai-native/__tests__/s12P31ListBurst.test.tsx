/**
 * S12-P31 (F73): each new revision replaced the analyses list read in flight, so a burst left the list on its old copy (`QE-P30d-library-next-page`:
 * 154 reads aborted in 22 s). A revision that arrives during a read is now owed one read after it. F71: 02's scope line follows the budget row.
 */
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { analysisBudgetWord, DEFAULT_BUDGET } from "../state/writeIndicator";
import { useRereadOnRevision } from "../state/useAnalysis";

type Props = { sessionId: string | null; revision: number | null; fetching: boolean };

function mounted(first: Props) {
  const reread = vi.fn();
  const view = renderHook(({ sessionId, revision, fetching }: Props) => useRereadOnRevision(sessionId, revision, reread, fetching), { initialProps: first });
  return { reread, rerender: view.rerender };
}

describe("S12-P31 F73: a revision during a read", () => {
  it("reads nothing on mount, and reads again at once when no read is in flight", () => {
    const { reread, rerender } = mounted({ sessionId: "s", revision: 1, fetching: false });
    expect(reread).not.toHaveBeenCalled();
    rerender({ sessionId: "s", revision: 2, fetching: false });
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it("leaves the read in flight alone and reads once after it answers, however many revisions came", () => {
    const { reread, rerender } = mounted({ sessionId: "s", revision: 1, fetching: true });
    for (const revision of [2, 3, 4]) rerender({ sessionId: "s", revision, fetching: true });
    expect(reread).not.toHaveBeenCalled();
    rerender({ sessionId: "s", revision: 4, fetching: false });
    expect(reread).toHaveBeenCalledTimes(1);
    rerender({ sessionId: "s", revision: 4, fetching: false });
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it("carries the last revision of a burst: the read owed is the one that sees it", () => {
    const { reread, rerender } = mounted({ sessionId: "s", revision: 1, fetching: false });
    rerender({ sessionId: "s", revision: 2, fetching: false });
    rerender({ sessionId: "s", revision: 2, fetching: true });
    rerender({ sessionId: "s", revision: 3, fetching: true });
    expect(reread).toHaveBeenCalledTimes(1);
    rerender({ sessionId: "s", revision: 3, fetching: false });
    expect(reread).toHaveBeenCalledTimes(2);
  });

  it("does not owe a read to another session", () => {
    const { reread, rerender } = mounted({ sessionId: "s", revision: 1, fetching: true });
    rerender({ sessionId: "s", revision: 2, fetching: true });
    rerender({ sessionId: "other", revision: 7, fetching: true });
    rerender({ sessionId: "other", revision: 7, fetching: false });
    expect(reread).not.toHaveBeenCalled();
  });
});

describe("S12-P31 F71: the budget word on 02's scope line", () => {
  it("names the profile alone while the row keeps its values", () => {
    expect(analysisBudgetWord({})).toBe("analysis_v1");
    expect(analysisBudgetWord({ cpu_ms: DEFAULT_BUDGET.cpu_ms, wall_ms: DEFAULT_BUDGET.wall_ms, max_bars: 500 })).toBe("analysis_v1");
  });

  it("says the row changed it, in either field", () => {
    expect(analysisBudgetWord({ cpu_ms: 45000 })).toBe("analysis_v1 · changed in the row below");
    expect(analysisBudgetWord({ wall_ms: 90000 })).toBe("analysis_v1 · changed in the row below");
  });
});
