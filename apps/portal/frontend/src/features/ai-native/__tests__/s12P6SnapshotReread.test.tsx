/**
 * S12-P6 (QE-J03 finding on the real cell): the re-read after a write must
 * start after the write. The first snapshot read of a fresh session is still
 * in flight when the draft is created; TanStack joins (does not cancel) a
 * read with no data held, so the old answer ("no draft yet") used to stand.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WorkspaceProvider, useWorkspace, type WorkspaceValue } from "../state/WorkspaceStore";
import { SID, snapshot } from "./fixtures";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

let captured: WorkspaceValue | null = null;
function Capture() {
  captured = useWorkspace();
  return null;
}

afterEach(() => {
  vi.unstubAllGlobals();
  captured = null;
});

describe("S12-P6 · snapshot re-read after a write", () => {
  it("a refetch asked while the first read is in flight reads again after it; the newer answer stands", async () => {
    let release: (() => void) | null = null;
    const reads: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!url.includes("/snapshot")) return json(200, {});
      const n = reads.length + 1;
      reads.push(n);
      if (n === 1) {
        await new Promise<void>((resolve) => { release = resolve; });
        return json(200, snapshot({ snapshot_revision: 1 }), { ETag: "\"snap-1\"" });
      }
      return json(200, snapshot({ snapshot_revision: 7 }), { ETag: "\"snap-7\"" });
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WorkspaceProvider actor="@probe" sessionId={SID}>
            <Capture />
          </WorkspaceProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(reads).toEqual([1]));
    let done: Promise<unknown> = Promise.resolve();
    act(() => {
      done = captured!.refetchSnapshot(); // the write's re-read, asked while read 1 (pre-write) is in flight
    });
    act(() => release!());
    await act(async () => {
      await done;
    });
    expect(reads).toEqual([1, 2]);
    await waitFor(() => expect(captured!.snapshot?.snapshot_revision).toBe(7));
  });

  it("with a copy held, one refetch is one read", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!url.includes("/snapshot")) return json(200, {});
      n += 1;
      return json(200, snapshot({ snapshot_revision: n }), { ETag: `"snap-${n}"` });
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WorkspaceProvider actor="@probe" sessionId={SID}>
            <Capture />
          </WorkspaceProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(captured!.snapshot?.snapshot_revision).toBe(1));
    await act(async () => {
      await captured!.refetchSnapshot();
    });
    expect(n).toBe(2);
  });
});
