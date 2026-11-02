/**
 * S12-P30 (F72, independent grade of the P30 receipts): a stream event used to replace the snapshot read in flight, so a burst of events faster
 * than one read left the screen on its old copy for the whole burst (`QE-P30d-library-next-page`: 809 reads aborted in 42 s, no answer).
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

type Read = { release: (answer?: Response) => void; aborted: boolean };

/** Every snapshot read waits for the test to release it, and records whether its signal was aborted. */
function heldReads(): Read[] {
  const reads: Read[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (!url.includes("/snapshot")) return json(200, {});
    const n = reads.length + 1;
    return new Promise<Response>((resolve, reject) => {
      const read: Read = { aborted: false, release: (answer) => resolve(answer ?? json(200, snapshot({ snapshot_revision: n }), { ETag: `"snap-${n}"` })) };
      reads.push(read);
      init?.signal?.addEventListener("abort", () => {
        read.aborted = true;
        reject(new DOMException("Aborted", "AbortError"));
      });
    });
  }));
  return reads;
}

function mount(sessionId: string = SID) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (id: string) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WorkspaceProvider actor="@probe" sessionId={id}>
          <Capture />
        </WorkspaceProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(tree(sessionId)), tree };
}

async function settle(reads: Read[]) {
  await waitFor(() => expect(reads.length).toBe(1));
  act(() => reads[0]!.release());
  await waitFor(() => expect(captured!.snapshot?.snapshot_revision).toBe(1));
}

afterEach(() => {
  vi.unstubAllGlobals();
  captured = null;
});

describe("S12-P30 · a burst of stream events and the snapshot read", () => {
  it("an event with nothing in flight reads at once", async () => {
    const reads = heldReads();
    mount();
    await settle(reads);
    act(() => captured!.readAfterEvent());
    await waitFor(() => expect(reads.length).toBe(2));
  });

  it("a burst during a read aborts nothing, and that read answers", async () => {
    const reads = heldReads();
    mount();
    await settle(reads);
    act(() => captured!.readAfterEvent());
    await waitFor(() => expect(reads.length).toBe(2));
    act(() => {
      for (let event = 0; event < 50; event += 1) captured!.readAfterEvent();
    });
    expect(reads.length).toBe(2);
    expect(reads[1]!.aborted).toBe(false);
    act(() => reads[1]!.release());
    await waitFor(() => expect(captured!.snapshot?.snapshot_revision).toBe(2));
  });

  it("the last event is read: one read follows the one in flight, and only one", async () => {
    const reads = heldReads();
    mount();
    await settle(reads);
    act(() => captured!.readAfterEvent());
    await waitFor(() => expect(reads.length).toBe(2));
    act(() => {
      for (let event = 0; event < 50; event += 1) captured!.readAfterEvent();
    });
    act(() => reads[1]!.release());
    await waitFor(() => expect(reads.length).toBe(3));
    act(() => reads[2]!.release());
    await waitFor(() => expect(captured!.snapshot?.snapshot_revision).toBe(3));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(reads.length).toBe(3);
  });

  it("a read that failed still leaves the event to be read", async () => {
    const reads = heldReads();
    mount();
    await settle(reads);
    act(() => captured!.readAfterEvent());
    await waitFor(() => expect(reads.length).toBe(2));
    act(() => captured!.readAfterEvent());
    act(() => reads[1]!.release(json(503, { error: { code: "UPSTREAM", message: "no" } })));
    await waitFor(() => expect(reads.length).toBe(3));
  });

  it("a write's re-read still replaces the read in flight, and an event asked during it follows", async () => {
    const reads = heldReads();
    mount();
    await settle(reads);
    act(() => captured!.readAfterEvent());
    await waitFor(() => expect(reads.length).toBe(2));
    let done: Promise<unknown> = Promise.resolve();
    act(() => {
      done = captured!.refetchSnapshot();
    });
    await waitFor(() => expect(reads.length).toBe(3));
    expect(reads[1]!.aborted).toBe(true);
    act(() => captured!.readAfterEvent());
    act(() => reads[2]!.release());
    await act(async () => {
      await done;
    });
    await waitFor(() => expect(reads.length).toBe(4));
    act(() => reads[3]!.release());
    await waitFor(() => expect(captured!.snapshot?.snapshot_revision).toBe(4));
  });

  it("an event asked for one session is not read after moving to another", async () => {
    const reads = heldReads();
    const view = mount();
    await settle(reads);
    act(() => captured!.readAfterEvent());
    await waitFor(() => expect(reads.length).toBe(2));
    act(() => captured!.readAfterEvent());
    const other = "ses_bbbbbbbbbbbbbbbbbbbb";
    view.rerender(view.tree(other));
    await waitFor(() => expect(reads.length).toBe(3));
    act(() => reads[2]!.release());
    await waitFor(() => expect(captured!.sessionId).toBe(other));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(reads.length).toBe(3);
  });

  it("a cold view reads nothing", async () => {
    const reads = heldReads();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <WorkspaceProvider actor="@probe" sessionId={null}>
            <Capture />
          </WorkspaceProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    act(() => captured!.readAfterEvent());
    expect(reads.length).toBe(0);
  });
});
