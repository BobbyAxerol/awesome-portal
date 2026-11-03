/**
 * S12-P31: a revision that arrives during an analyses list read is owed one read after it, the hardening behind F73. The 154 "aborted" reads F73 named
 * were answered 304s (F75), so no cell run has seen this case. F71: 02's scope line follows the budget row.
 */
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { analysisBudgetWord, DEFAULT_BUDGET } from "../state/writeIndicator";
import { useRereadOnRevision } from "../state/useAnalysis";

type Props = { sessionId: string | null; revision: number | null };
type Read = { session: string | null; release: () => void; aborted: boolean };

/* S12-A3 W3E (F76): the hook reads through the cache (`readAfterRead`), so these cases hold a real list read per session. */
function mounted(first: Props, settled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const reads: Read[] = [];
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const view = renderHook(
    ({ sessionId, revision }: Props) => {
      const key = ["list", sessionId ?? "@none"];
      useQuery({
        queryKey: key,
        enabled: sessionId !== null,
        queryFn: ({ signal }) =>
          new Promise<number>((resolve, reject) => {
            const read: Read = { session: sessionId, aborted: false, release: () => resolve(reads.length) };
            reads.push(read);
            signal.addEventListener("abort", () => {
              read.aborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      });
      useRereadOnRevision(sessionId, revision, key);
    },
    { initialProps: first, wrapper },
  );
  const after = async () => {
    await act(async () => {
      for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  const start = async () => {
    await waitFor(() => expect(reads.length).toBe(1));
    if (settled) act(() => reads[0]!.release());
    await after();
  };
  return { reads, rerender: view.rerender, start, after };
}

describe("S12-P31: a revision during a read", () => {
  it("reads nothing on mount, and reads again at once when no read is in flight", async () => {
    const view = mounted({ sessionId: "s", revision: 1 });
    await view.start();
    expect(view.reads.length).toBe(1);
    view.rerender({ sessionId: "s", revision: 2 });
    await view.after();
    expect(view.reads.length).toBe(2);
  });

  it("leaves the read in flight alone and reads once after it answers, however many revisions came", async () => {
    const view = mounted({ sessionId: "s", revision: 1 }, false);
    await view.start();
    for (const revision of [2, 3, 4]) view.rerender({ sessionId: "s", revision });
    await view.after();
    expect(view.reads.length).toBe(1);
    act(() => view.reads[0]!.release());
    await view.after();
    expect(view.reads.length).toBe(2);
    expect(view.reads[0]!.aborted).toBe(false);
    act(() => view.reads[1]!.release());
    await view.after();
    expect(view.reads.length).toBe(2);
  });

  it("carries the last revision of a burst: the read owed is the one that sees it", async () => {
    const view = mounted({ sessionId: "s", revision: 1 });
    await view.start();
    view.rerender({ sessionId: "s", revision: 2 });
    await view.after();
    expect(view.reads.length).toBe(2);
    view.rerender({ sessionId: "s", revision: 3 });
    await view.after();
    expect(view.reads.length).toBe(2);
    expect(view.reads[1]!.aborted).toBe(false);
    act(() => view.reads[1]!.release());
    await view.after();
    expect(view.reads.length).toBe(3);
  });

  it("does not owe a read to another session", async () => {
    const view = mounted({ sessionId: "s", revision: 1 }, false);
    await view.start();
    view.rerender({ sessionId: "s", revision: 2 });
    view.rerender({ sessionId: "other", revision: 7 });
    await view.after();
    act(() => view.reads[0]!.release());
    await view.after();
    expect(view.reads.map((read) => read.session)).toEqual(["s", "other"]);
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
