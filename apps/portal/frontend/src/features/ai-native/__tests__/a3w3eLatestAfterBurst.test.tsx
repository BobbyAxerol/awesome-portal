/**
 * S12-A3 W3E (F76, A3 §9.1): the latest state after a finite burst, on the reads F72 left with the old cancel.
 *
 * F72 (`3d130e7c`) stopped a stream event from replacing the snapshot read in flight. Three other reads kept the cancel: the
 * subject reads of `applyLiveEvent` (experiment, analysis, the session's analyses), the analyses list 01 re-reads on a new
 * revision (`useRereadOnRevision`), and the snapshot re-read of a gap (`onGap`). Each case below sends a burst through the real
 * code path and checks: nothing aborted, a bounded number of reads, the last read answers, and the copy held at the end is the
 * server's latest; a write's re-read still replaces (its receipt is a read barrier); and an answer of one scope never lands in
 * another.
 */
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeEvent } from "../api/types";
import { SessionAnalyses } from "../screens/SessionAnalyses";
import { ConversationProvider, useConversation, type ConversationValue } from "../state/ConversationStore";
import { applyLiveEvent } from "../state/live";
import { WorkspaceProvider, useWorkspace, type WorkspaceValue } from "../state/WorkspaceStore";
import { ev, idBody, json, SID, snapshot } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const ACTOR = "@probe";
const WS = "w3e";
const EXP = "exp_aaaaaaaaaaaaaaaaaaaa";
const AN = "an_aaaaaaaaaaaaaaaaaaaa";
/** The closing workload of `QE-P30d-library-next-page` (A3 §9.2: never fewer than 202). */
const BURST = 202;

/** Waits for the timers and microtasks the cache and React schedule, without a fixed sleep in any assertion. */
async function quiet() {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

type Held = { revision: number; aborted: boolean; answered: boolean; release: () => void; fail: () => void };

/**
 * One cached read whose server state moves with `bump()`. A read answers the state the server had when it started, so a read
 * that started before the last write answers an older copy: the final copy is the latest only if a read started after the last event.
 */
function heldRead(client: QueryClient, key: readonly unknown[]) {
  const reads: Held[] = [];
  let server = 0;
  const observer = new QueryObserver(client, {
    queryKey: key,
    retry: false,
    queryFn: ({ signal }) =>
      new Promise<{ revision: number }>((resolve, reject) => {
        const read: Held = {
          revision: server,
          aborted: false,
          answered: false,
          release: () => {
            read.answered = true;
            resolve({ revision: read.revision });
          },
          fail: () => {
            read.answered = true;
            reject(new Error("503 UPSTREAM"));
          },
        };
        reads.push(read);
        signal.addEventListener("abort", () => {
          read.aborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
  });
  const unsubscribe = observer.subscribe(() => undefined);
  return {
    reads,
    unsubscribe,
    bump: () => {
      server += 1;
      return server;
    },
    server: () => server,
    held: () => (client.getQueryData(key) as { revision: number } | undefined)?.revision ?? null,
    aborted: () => reads.filter((read) => read.aborted).length,
    open: () => reads.filter((read) => !read.answered && !read.aborted),
  };
}

const experimentEvent = (sequence: number) =>
  ev("snapshot.invalidated", { snapshot_revision: sequence, reason_code: "EXPERIMENT_CHANGED", subject: { kind: "EXPERIMENT", id: EXP, parent_id: null, revision: sequence, state: "RUNNING" } }, sequence);
const attemptEvent = (sequence: number, parent: string | null = AN) =>
  ev("snapshot.invalidated", { snapshot_revision: sequence, reason_code: "ANALYSIS_CHANGED", subject: { kind: "ANALYSIS_ATTEMPT", id: `att_${idBody(sequence)}`, parent_id: parent, revision: sequence, state: "RUNNING" } }, sequence);

function live(client: QueryClient, event: AiNativeEvent, sessionId: string = SID) {
  applyLiveEvent(client, ACTOR, WS, sessionId, event, { reread: true });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("F76 · the subject reads of applyLiveEvent under a burst", () => {
  it(`a burst of ${BURST} experiment events during a read aborts nothing, costs one read after it, and ends on the latest copy`, async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const experiment = heldRead(client, aiNativeKeys.experiment(ACTOR, WS, EXP));
    await waitFor(() => expect(experiment.reads.length).toBe(1));
    act(() => experiment.reads[0]!.release());
    await quiet();

    act(() => live(client, experimentEvent(experiment.bump())));
    await waitFor(() => expect(experiment.reads.length).toBe(2));
    act(() => {
      for (let event = 0; event < BURST - 1; event += 1) live(client, experimentEvent(experiment.bump()));
    });
    await quiet();
    expect(experiment.aborted(), "no event replaces the read in flight").toBe(0);
    expect(experiment.reads.length, "the burst waits for the read in flight").toBe(2);

    act(() => experiment.reads[1]!.release());
    await waitFor(() => expect(experiment.reads.length).toBe(3));
    expect(experiment.reads[2]!.revision, "the read owed starts after the last event").toBe(experiment.server());
    act(() => experiment.reads[2]!.release());
    await quiet();
    expect(experiment.held(), "the copy held is the server's latest").toBe(BURST);
    expect(experiment.reads.length, "one read in flight and one after it, for the whole burst").toBe(3);
    expect(experiment.aborted()).toBe(0);
    experiment.unsubscribe();
  });

  it(`an attempt burst re-reads the analysis and the session's list the same way (${BURST} events, both latest)`, async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const analysis = heldRead(client, aiNativeKeys.analysis(ACTOR, WS, AN));
    const list = heldRead(client, aiNativeKeys.analyses(ACTOR, WS, SID));
    await waitFor(() => expect(analysis.reads.length + list.reads.length).toBe(2));
    act(() => {
      analysis.reads[0]!.release();
      list.reads[0]!.release();
    });
    await quiet();

    act(() => {
      for (let event = 1; event <= BURST; event += 1) {
        analysis.bump();
        list.bump();
        live(client, attemptEvent(event));
      }
    });
    await quiet();
    for (const read of [analysis, list]) {
      expect(read.aborted()).toBe(0);
      expect(read.reads.length).toBe(2);
      act(() => read.reads[1]!.release());
    }
    await waitFor(() => expect(analysis.reads.length + list.reads.length).toBe(6));
    act(() => {
      analysis.reads[2]!.release();
      list.reads[2]!.release();
    });
    await quiet();
    expect([analysis.held(), list.held()]).toEqual([BURST, BURST]);
    expect([analysis.reads.length, list.reads.length, analysis.aborted() + list.aborted()]).toEqual([3, 3, 0]);
  });

  it("a read that failed still leaves the events to be read", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const experiment = heldRead(client, aiNativeKeys.experiment(ACTOR, WS, EXP));
    await waitFor(() => expect(experiment.reads.length).toBe(1));
    act(() => live(client, experimentEvent(experiment.bump())));
    act(() => experiment.reads[0]!.fail());
    await waitFor(() => expect(experiment.reads.length).toBe(2));
    act(() => experiment.reads[1]!.release());
    await quiet();
    expect(experiment.held()).toBe(1);
  });

  it("a write's re-read still replaces the read in flight (the receipt is a read barrier), and an event during it is read after it", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = aiNativeKeys.experiment(ACTOR, WS, EXP);
    const experiment = heldRead(client, key);
    await waitFor(() => expect(experiment.reads.length).toBe(1));
    act(() => experiment.reads[0]!.release());
    await quiet();
    act(() => live(client, experimentEvent(experiment.bump())));
    await waitFor(() => expect(experiment.reads.length).toBe(2));

    /* The approval's receipt: the screen invalidates its read (VerifyProbe's approve path), which must start after the write. */
    const approved = experiment.bump();
    act(() => void client.invalidateQueries({ queryKey: key }));
    await waitFor(() => expect(experiment.reads.length).toBe(3));
    expect(experiment.reads[1]!.aborted, "the write's re-read replaces the event's read").toBe(true);
    expect(experiment.reads[2]!.revision, "the read after the receipt reaches at least the receipt's revision").toBeGreaterThanOrEqual(approved);

    act(() => live(client, experimentEvent(experiment.bump())));
    await quiet();
    expect(experiment.reads[2]!.aborted, "an event never replaces the write's re-read").toBe(false);
    act(() => experiment.reads[2]!.release());
    await waitFor(() => expect(experiment.reads.length).toBe(4));
    act(() => experiment.reads[3]!.release());
    await quiet();
    expect(experiment.held()).toBe(experiment.server());
  });

  it("an event for a read nobody shows marks it stale for its next mount, and reads nothing now", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = aiNativeKeys.experiment(ACTOR, WS, EXP);
    client.setQueryData(key, { revision: 0 });
    const queryFn = vi.fn(async () => ({ revision: 1 }));
    act(() => live(client, experimentEvent(1)));
    await quiet();
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    const observer = new QueryObserver(client, { queryKey: key, queryFn, retry: false });
    const unsubscribe = observer.subscribe(() => undefined);
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    unsubscribe();
  });

  it("a read owed in one session is not paid by another: after the switch the old read answers into its own key only", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const other = `ses_${idBody(77)}`;
    const before = heldRead(client, aiNativeKeys.experiments(ACTOR, WS, SID));
    await waitFor(() => expect(before.reads.length).toBe(1));
    act(() => live(client, ev("snapshot.invalidated", { snapshot_revision: 1, reason_code: "EXPERIMENT_CHANGED", subject: { kind: "EXPERIMENT", id: EXP, parent_id: null, revision: 1, state: "RUNNING" } }, 1)));
    /* The screen moves to another session: the first list is no longer shown, the new one is. */
    before.unsubscribe();
    const after = heldRead(client, aiNativeKeys.experiments(ACTOR, WS, other));
    await waitFor(() => expect(after.reads.length).toBe(1));
    act(() => after.reads[0]!.release());
    await quiet();
    act(() => before.reads[0]!.release());
    await quiet();
    expect(before.reads.length, "the old session's owed read is not sent once nobody shows it").toBe(1);
    expect(after.reads.length).toBe(1);
    expect(client.getQueryData(aiNativeKeys.experiments(ACTOR, WS, other))).toEqual({ revision: 0 });
    after.unsubscribe();
  });
});

describe("F76 · 01's analyses list under a burst of revisions and attempt events", () => {
  type ListRead = { aborted: boolean; release: () => void; n: number };
  const page = (count: number) => ({
    schema_version: "ai_native.analysis_list.v1",
    session_id: SID,
    items: Array.from({ length: count }, (_, index) => ({
      analysis_id: `an_${idBody(index + 1)}`,
      kind: "FORMULA",
      question: `q${index + 1}`,
      status: "SUCCEEDED",
      attempts: 1,
      binding_ref: null,
      created_at_utc_ms: 1760000000000,
      updated_at_utc_ms: 1760000000000,
    })),
    as_of_utc_ms: 1760000000000,
    complete: true,
    continuation: null,
    etag: `"an-list-${count}"`,
  });

  it(`${BURST} revisions with their attempt events abort no list read, cost two reads after the first, and the rows shown are the server's latest`, async () => {
    const reads: ListRead[] = [];
    let rows = 1;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!url.startsWith(`${API}/analyses?`)) return json(200, {});
        const n = rows;
        return new Promise<Response>((resolve, reject) => {
          const read: ListRead = { aborted: false, n, release: () => resolve(json(200, page(n), { ETag: `"an-list-${n}"` })) };
          reads.push(read);
          init?.signal?.addEventListener("abort", () => {
            read.aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (revision: number) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SessionAnalyses actor={ACTOR} workspaceKey={WS} sessionId={SID} revision={revision} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const view = render(tree(1));
    await waitFor(() => expect(reads.length).toBe(1));
    act(() => reads[0]!.release());
    await waitFor(() => expect(document.querySelectorAll("[data-session-analysis]").length).toBe(1));

    /* A new agent analysis appears with each step: the attempt's event and then the snapshot's new revision. */
    rows += 1;
    act(() => live(client, attemptEvent(1, null)));
    await waitFor(() => expect(reads.length).toBe(2));
    for (let step = 2; step <= BURST; step += 1) {
      rows += 1;
      act(() => live(client, attemptEvent(step, null)));
      view.rerender(tree(step));
    }
    await quiet();
    expect(reads.filter((read) => read.aborted).length, "no event or revision replaces the list read in flight").toBe(0);
    expect(reads.length).toBe(2);
    act(() => reads[1]!.release());
    await waitFor(() => expect(reads.length).toBe(3));
    act(() => reads[2]!.release());
    await quiet();
    expect(reads.length).toBe(3);
    expect(reads.filter((read) => read.aborted).length).toBe(0);
    const shown = [...document.querySelectorAll("[data-session-analysis]")].map((row) => row.getAttribute("data-session-analysis"));
    expect(shown.length, "the list shows the server's rows after the last step").toBe(rows);
    expect(shown[shown.length - 1]).toBe(`an_${idBody(rows)}`);
  });
});

describe("F76 · a gap on the stream", () => {
  class FakeEventSource {
    static instances: FakeEventSource[] = [];
    listeners = new Map<string, ((message: MessageEvent<string>) => void)[]>();
    onmessage: ((message: MessageEvent<string>) => void) | null = null;
    onerror: (() => void) | null = null;
    onopen: (() => void) | null = null;
    constructor(public url: string) {
      FakeEventSource.instances.push(this);
    }
    addEventListener(name: string, listener: (message: MessageEvent<string>) => void) {
      this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
    }
    close() {}
    emit(data: unknown) {
      for (const listener of this.listeners.get("ai_native.event") ?? []) listener({ data: JSON.stringify(data) } as MessageEvent<string>);
    }
  }

  let workspace: WorkspaceValue | null = null;
  let conversation: ConversationValue | null = null;
  function Capture() {
    workspace = useWorkspace();
    conversation = useConversation();
    return null;
  }

  type SnapRead = { session: string; aborted: boolean; release: () => void };
  type ActivityRead = { session: string; after: number; release: (items: AiNativeEvent[]) => void };
  let snapReads: SnapRead[] = [];
  let activityReads: ActivityRead[] = [];
  let snapRevision = 1;

  function serve() {
    snapReads = [];
    activityReads = [];
    snapRevision = 1;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const session = /\/sessions\/(ses_[a-z0-9]+)\//.exec(url)?.[1] ?? "";
        if (url.includes("/snapshot")) {
          const n = snapRevision;
          return new Promise<Response>((resolve, reject) => {
            const read: SnapRead = { session, aborted: false, release: () => resolve(json(200, snapshot({ session_id: session, snapshot_revision: n }), { ETag: `"snap-${session}-${n}"` })) };
            snapReads.push(read);
            init?.signal?.addEventListener("abort", () => {
              read.aborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
          });
        }
        if (url.includes("/activity")) {
          const after = Number(new URL(url, "http://x").searchParams.get("after_seq") ?? "0");
          return new Promise<Response>((resolve) => {
            activityReads.push({
              session,
              after,
              release: (items) =>
                resolve(json(200, { schema_version: "ai_native.activity_page.v1", session_id: session, items, next_after_seq: null, has_more: false, event_cursor: items.length > 0 ? items[items.length - 1]!.sequence : after, as_of_utc_ms: 1 })),
            });
          });
        }
        return json(200, {});
      }),
    );
  }

  function mount(sessionId: string) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (id: string) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WorkspaceProvider actor={ACTOR} sessionId={id}>
            <ConversationProvider EventSourceImpl={FakeEventSource as unknown as typeof EventSource}>
              <Capture />
            </ConversationProvider>
          </WorkspaceProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
    return { ...render(tree(sessionId)), tree };
  }

  const streamsOf = (session: string) => FakeEventSource.instances.filter((source) => source.url.includes(`/sessions/${session}/events`));
  const task = (sequence: number) => ev("task.state_changed", { task_id: "tsk_aaaaaaaaaaaaaaaaaaaa", from: null, to: "RUNNING", reason_code: null }, sequence);
  const invalidated = (sequence: number) => ev("snapshot.invalidated", { snapshot_revision: sequence, reason_code: "TASK_STATE_CHANGED" }, sequence);

  beforeEach(() => {
    window.sessionStorage.clear();
    FakeEventSource.instances = [];
    workspace = null;
    conversation = null;
    serve();
  });

  async function opened(session: string) {
    await waitFor(() => expect(snapReads.length).toBeGreaterThan(0));
    act(() => snapReads[snapReads.length - 1]!.release());
    await waitFor(() => expect(activityReads.some((read) => read.session === session)).toBe(true));
    act(() => activityReads.find((read) => read.session === session)!.release([]));
    await waitFor(() => expect(streamsOf(session).length).toBe(1));
  }

  it("a gap during a snapshot read leaves that read to answer and asks for one read after it, which reaches the latest revision", async () => {
    mount(SID);
    await opened(SID);
    const [stream] = streamsOf(SID);
    snapRevision = 2;
    act(() => stream!.emit(invalidated(1)));
    await waitFor(() => expect(snapReads.length).toBe(2));
    /* The next frame skips 2…4: the client's own gap. */
    snapRevision = 5;
    act(() => stream!.emit(task(5)));
    await waitFor(() => expect(activityReads.some((read) => read.session === SID && read.after === 1)).toBe(true));
    expect(snapReads[1]!.aborted, "the gap does not replace the snapshot read in flight").toBe(false);
    act(() => snapReads[1]!.release());
    await waitFor(() => expect(snapReads.length).toBe(3));
    act(() => snapReads[2]!.release());
    await waitFor(() => expect(workspace!.snapshot?.snapshot_revision).toBe(5));
    act(() => activityReads.find((read) => read.after === 1)!.release([task(2), task(3), task(4), task(5)]));
    await quiet();
    expect(snapReads.filter((read) => read.aborted).length).toBe(0);
    expect(snapReads.length, "one read in flight and one after the gap").toBe(3);
    expect(conversation!.projection.lastSeq).toBe(5);
  });

  it("a gap's Activity read that answers after a session switch never lands in the new session", async () => {
    const view = mount(SID);
    await opened(SID);
    const [stream] = streamsOf(SID);
    act(() => stream!.emit(task(1)));
    act(() => stream!.emit(task(4)));
    await waitFor(() => expect(activityReads.some((read) => read.session === SID && read.after === 1)).toBe(true));

    const other = `ses_${idBody(4242)}`;
    view.rerender(view.tree(other));
    await waitFor(() => expect(activityReads.some((read) => read.session === other)).toBe(true));
    act(() => activityReads.find((read) => read.session === other)!.release([]));
    for (const read of snapReads.filter((item) => item.session === other)) act(() => read.release());
    await waitFor(() => expect(streamsOf(other).length).toBe(1));
    expect(conversation!.projection.lastSeq).toBe(0);

    /* The first session's gap read answers now, late. */
    act(() => activityReads.find((read) => read.session === SID && read.after === 1)!.release([task(2), task(3), task(4)]));
    await quiet();
    expect(conversation!.projection.lastSeq, "the new session's Activity holds none of the old session's events").toBe(0);
    expect(streamsOf(other).length, "the old session's recovery does not reopen the new session's stream").toBe(1);

    /* The new session's own gap is still read: the old recovery does not hold it back. */
    const [next] = streamsOf(other);
    act(() => next!.emit(task(1)));
    act(() => next!.emit(task(3)));
    await waitFor(() => expect(activityReads.some((read) => read.session === other && read.after === 1)).toBe(true));
  });
});
