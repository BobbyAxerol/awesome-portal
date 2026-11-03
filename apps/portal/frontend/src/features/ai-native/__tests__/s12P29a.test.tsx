/**
 * S12-P29A · composer follows the server (F26), the 06 Check row says what to
 * do (F35), the module says why it is off (F57).
 *
 * UI_FIXTURE lane (fetch stubs, jsdom): nothing here is a real-lane receipt.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { AI_NATIVE_COPY } from "../api/aiNativeRefusal";
import type { ActionAffordance, AiNativeDraft, AiNativeEvent, AiNativeValidation, SessionSnapshot } from "../api/types";
import { AI_NATIVE_START, sessionPath } from "../routes";
import { CheckCandidateRow } from "../screens/CheckCandidate";
import { reasonText } from "../state/axes";
import { ConversationProvider, READ_AFTER_RECEIPT, useConversation, type ConversationValue } from "../state/ConversationStore";
import { useWorkspace, WorkspaceProvider, type WorkspaceValue } from "../state/WorkspaceStore";
import { affordance, AGENT_TRN, json, listPage, session, SID, snapshot, TID } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";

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
  removeEventListener(): void {}
  close(): void {}
  emit(data: unknown) {
    for (const listener of this.listeners.get("ai_native.event") ?? []) listener({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
}

/* --------------------------------------------------------------------- F26 */

const RECEIPT = {
  schema_version: "ai_native.turn_receipt.v1",
  replayed: false,
  turn: { turn_id: "trn_cccccccccccccccccccc", task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-p29a-00001", text: "x", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
  task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
  attempt: { attempt_id: "att_cccccccccccccccccccc", turn_id: AGENT_TRN, ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
};
const BUSY_ROW = affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: "task RUNNING · stop it or wait for the reply" });

interface World {
  busy: boolean;
  cursor: number;
  activity: unknown[];
  message: () => Response | Promise<Response>;
  /** Holds the next snapshot reads: each call answers with the promise's result. */
  holds: ((value?: unknown) => void)[];
  hold: boolean;
  /** Every snapshot read answers 500. */
  failReads?: boolean;
}

let calls: { url: string; method: string; body: unknown }[] = [];
const of = (part: string) => calls.filter((call) => call.url.includes(part));

function worldSnapshot(world: World): SessionSnapshot {
  return snapshot({ event_cursor: world.cursor, available_actions: [world.busy ? BUSY_ROW : affordance()] });
}

function serve(world: World) {
  calls = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes("/messages") && method === "POST") return world.message();
      if (url === `${API}/sessions` && method === "POST") return json(201, { schema_version: "ai_native.session_create.v1", session: session({ task_state: null }), replayed: false });
      if (url.includes("/snapshot")) {
        if (world.hold) await new Promise((resolve) => world.holds.push(resolve));
        if (world.failReads) return json(500, { error: { code: "AI_NATIVE_UNAVAILABLE", message: "down" }, request_id: "r8" });
        return json(200, worldSnapshot(world));
      }
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: world.activity, next_after_seq: null, has_more: false, event_cursor: world.activity.length, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
    }),
  );
}

function makeWorld(patch: Partial<World> = {}): World {
  const world: World = { busy: false, cursor: 4, activity: [], holds: [], hold: false, message: () => {
    world.busy = true;
    world.cursor += 3;
    return json(202, RECEIPT);
  }, ...patch };
  return world;
}

function open(path = sessionPath(SID)) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const findAffordanceOf = (held: SessionSnapshot | null) => held?.available_actions.find((row) => row.action_id === "conversation.send") ?? null;
const rejectedLine = { code: "AI_NATIVE_CONFLICT", message: "moved" } as WorkspaceValue["conflict"] as NonNullable<WorkspaceValue["conflict"]>;
const reasonOf = (button: HTMLElement) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
const invalidated = (sequence: number): AiNativeEvent =>
  ({ event_id: `evt_${sequence}`, session_id: SID, task_id: null, turn_id: null, attempt_id: null, sequence, type: "snapshot.invalidated", at_utc_ms: 1, schema_version: "ai_native.event.v1", payload: { snapshot_revision: sequence, reason_code: "TASK_STATE_CHANGED" } }) as unknown as AiNativeEvent;

async function typed(text: string) {
  await screen.findByText(/snapshot 4/);
  await waitFor(() => expect(send().disabled).toBe(false));
  await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
  fireEvent.change(box(), { target: { value: text } });
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  FakeEventSource.instances = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  READ_AFTER_RECEIPT.boundMs = 10_000;
});

describe("S12-P29A F26 · Send follows the server after a send", () => {
  it("the receipt alone does not free Send: it stays busy until a read that starts after the receipt answers, then carries the server's reason, with no stream event", async () => {
    const world = makeWorld();
    serve(world);
    open();
    await typed("first");
    const reads = of("/snapshot").length;
    world.hold = true;
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await waitFor(() => expect(of("/snapshot").length).toBe(reads + 1));
    expect(box().value).toBe("");
    expect(send().disabled).toBe(true);
    expect(send().getAttribute("aria-busy")).toBe("true");
    world.hold = false;
    await act(async () => {
      world.holds.splice(0).forEach((release) => release());
    });
    await waitFor(() => expect(reasonOf(send())).toContain(`Send · ${reasonText("AI_NATIVE_REASON_TASK_BUSY")}`));
    expect(send().disabled).toBe(true);
    expect(send().getAttribute("aria-busy")).toBeNull();
    expect(of("/messages")).toHaveLength(1);
  });

  /* S12-A3 W3E (F76): these two cases were "an invalidation replaces the post-receipt read". The event here lands as a client gap
     (the stream opens at 0, the event is 7), and a gap's snapshot re-read cancelled the read in flight. A gap now asks for one read
     after it, as an event does since F72, so nothing replaces the post-receipt read: Send waits for that read, and one read follows. */
  it("an event during the post-receipt read leaves it to answer: Send waits for it, and one read follows for the event", async () => {
    const world = makeWorld();
    serve(world);
    open();
    await typed("first");
    const reads = of("/snapshot").length;
    world.hold = true;
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/snapshot").length).toBe(reads + 1));
    await act(async () => {
      FakeEventSource.instances[FakeEventSource.instances.length - 1].emit(invalidated(7));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(of("/snapshot").length, "the event never replaces the post-receipt read").toBe(reads + 1);
    expect(send().disabled).toBe(true);
    expect(send().getAttribute("aria-busy")).toBe("true");
    world.hold = false;
    await act(async () => {
      world.holds.splice(0).forEach((release) => release());
    });
    await waitFor(() => expect(of("/snapshot").length).toBe(reads + 2));
    await waitFor(() => expect(reasonOf(send())).toContain(reasonText("AI_NATIVE_REASON_TASK_BUSY")));
    expect(send().getAttribute("aria-busy")).toBeNull();
  });

  it("two events in a row during the post-receipt read cost one read after it, and Send still waits for the post-receipt read", async () => {
    const world = makeWorld();
    serve(world);
    open();
    await typed("first");
    const reads = of("/snapshot").length;
    world.hold = true;
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/snapshot").length).toBe(reads + 1));
    for (const sequence of [7, 8]) {
      await act(async () => {
        FakeEventSource.instances[FakeEventSource.instances.length - 1].emit(invalidated(sequence));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    expect(of("/snapshot").length, "no event replaces the post-receipt read").toBe(reads + 1);
    expect(send().disabled).toBe(true);
    expect(send().getAttribute("aria-busy")).toBe("true");
    world.hold = false;
    await act(async () => {
      world.holds.splice(0).forEach((release) => release());
    });
    await waitFor(() => expect(reasonOf(send())).toContain(reasonText("AI_NATIVE_REASON_TASK_BUSY")));
    expect(send().getAttribute("aria-busy")).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(of("/snapshot").length, "the two events cost one read after the post-receipt read").toBe(reads + 2);
  });

  it("a send refused 409 TASK_BUSY keeps the text, reads the snapshot so Send carries the server's state, and clears its line once Send is offered again", async () => {
    const world = makeWorld();
    let refuse = true;
    world.message = () => {
      if (!refuse) return json(202, RECEIPT);
      world.busy = true; /* another view holds the task: this view's snapshot still offers Send */
      return json(409, { error: { code: "AI_NATIVE_TASK_BUSY", message: "A task is still running" }, request_id: "r2" });
    };
    serve(world);
    open();
    await typed("keep me");
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(document.querySelector("[data-send-refusal]")?.textContent).toBe(`not sent · ${AI_NATIVE_COPY.taskBusy} · your text is kept`));
    expect(box().value).toBe("keep me");
    await waitFor(() => expect(send().disabled).toBe(true));
    expect(reasonOf(send())).toContain(reasonText("AI_NATIVE_REASON_TASK_BUSY"));
    expect(of("/messages")).toHaveLength(1);
    /* The turn ends: the server's next read offers Send, and the refusal has no more to say. */
    world.busy = false;
    refuse = false;
    await act(async () => {
      FakeEventSource.instances[FakeEventSource.instances.length - 1].emit(invalidated(9));
    });
    await waitFor(() => expect(send().disabled).toBe(false));
    await waitFor(() => expect(document.querySelector("[data-send-refusal]")).toBeNull());
    expect(box().value).toBe("keep me");
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(2));
    expect((of("/messages")[1].body as { text: string }).text).toBe("keep me");
  });

  it("P29F: a read after the receipt that fails frees Send, keeps the accepted turn and claims nothing", async () => {
    const world = makeWorld();
    serve(world);
    open();
    await typed("first");
    world.failReads = true;
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await waitFor(() => expect(send().getAttribute("aria-busy")).toBeNull());
    expect(box().value).toBe("");
    expect(document.body.textContent).not.toContain("not sent");
    expect(of("/messages")).toHaveLength(1);
  });

  it("P29F: a read after the receipt that never answers frees Send at the bound; the server decides the next send, and its TASK_BUSY stays the typed refusal", async () => {
    READ_AFTER_RECEIPT.boundMs = 300;
    const world = makeWorld();
    serve(world);
    open();
    await typed("first");
    world.hold = true;
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    expect(send().getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(send().getAttribute("aria-busy")).toBeNull());
    expect(document.body.textContent).not.toContain("not sent");
    fireEvent.change(box(), { target: { value: "second" } });
    world.message = () => json(409, { error: { code: "AI_NATIVE_TASK_BUSY", message: "task running" }, request_id: "r9" });
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(2));
    await waitFor(() => expect(document.body.textContent).toContain(`not sent · ${AI_NATIVE_COPY.taskBusy} · your text is kept`));
    expect(box().value).toBe("second");
    await waitFor(() => expect(send().getAttribute("aria-busy")).toBeNull());
  });

  it("P29F: a TASK_BUSY line goes on the read that answers, even when Send was already offered on this view", async () => {
    const world = makeWorld();
    world.message = () => json(409, { error: { code: "AI_NATIVE_TASK_BUSY", message: "task running" }, request_id: "r9" });
    serve(world);
    open();
    await typed("first");
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await waitFor(() => expect(send().getAttribute("aria-busy")).toBeNull());
    await waitFor(() => expect(document.body.textContent).not.toContain("not sent"));
    expect(send().disabled).toBe(false);
    expect(box().value).toBe("first");
  });

  it("the first Send of a new session: the session's first read lands before the message commits, and Send still ends on the server's reason, with no read of a null session", async () => {
    const world = makeWorld();
    const receipt = world.message;
    world.message = async () => {
      while (of("/snapshot").length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return receipt();
    };
    serve(world);
    open(AI_NATIVE_START);
    fireEvent.change(await screen.findByRole("textbox", { name: "Message" }), { target: { value: "first" } });
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await waitFor(() => expect(reasonOf(send())).toContain(reasonText("AI_NATIVE_REASON_TASK_BUSY")));
    expect(send().disabled).toBe(true);
    expect(calls.filter((call) => call.url.includes("/sessions/null"))).toEqual([]);
  });

  it("an invalidation the Activity read carried re-reads a snapshot older than it (the stream opens after that event)", async () => {
    const world = makeWorld({ cursor: 1, activity: [invalidated(3)] });
    serve(world);
    /* The first snapshot read predates the task; everything after it sees the running task. */
    let first = true;
    const fetcher = vi.mocked(fetch).getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const answer = await fetcher(url, init);
        if (url.includes("/snapshot") && first) {
          first = false;
          world.busy = true;
          world.cursor = 3;
        }
        return answer;
      }),
    );
    open();
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(send().disabled).toBe(true));
    expect(reasonOf(send())).toContain(reasonText("AI_NATIVE_REASON_TASK_BUSY"));
    expect(of("/snapshot")).toHaveLength(2);
  });

  it("an Activity read adds no snapshot read when the snapshot already covers its invalidations", async () => {
    const world = makeWorld({ cursor: 3, activity: [invalidated(3)] });
    serve(world);
    open();
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    await act(async () => undefined);
    expect(of("/snapshot")).toHaveLength(1);
  });
});

describe("S12-P29H · a session-less view reads no snapshot; the first Send's read waits for the session's render", () => {
  /** The route's session as a prop the test moves: on the cell the render that carries a created session can come after the POST's answer. */
  function coldView() {
    const held: { workspace: WorkspaceValue | null; conversation: ConversationValue | null; arrive: (id: string) => void } = { workspace: null, conversation: null, arrive: () => undefined };
    const Capture = () => {
      held.workspace = useWorkspace();
      held.conversation = useConversation();
      return null;
    };
    const Route_ = () => {
      const [sessionId, setSessionId] = useState<string | null>(null);
      held.arrive = setSessionId;
      return (
        <WorkspaceProvider actor="@probe" sessionId={sessionId}>
          <ConversationProvider EventSourceImpl={FakeEventSource as unknown as typeof EventSource}>
            <Capture />
          </ConversationProvider>
        </WorkspaceProvider>
      );
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Route_ />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return { workspace: () => held.workspace as WorkspaceValue, conversation: () => held.conversation as ConversationValue, arrive: (id: string) => held.arrive(id) };
  }
  const nullReads = () => calls.filter((call) => call.url.includes("/sessions/null"));
  const firstSend = async (view: ReturnType<typeof coldView>) => {
    await act(async () => {
      view.conversation().setDraft("first");
    });
    let sent: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      sent = view.conversation().send();
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return { sent };
  };

  it("refetchSnapshot and reloadAfterConflict send no GET on a cold view; Reload still clears the conflict and counts", async () => {
    serve(makeWorld());
    const view = coldView();
    await act(async () => {
      await view.workspace().refetchSnapshot();
    });
    await act(async () => {
      view.workspace().reportConflict(rejectedLine);
    });
    expect(view.workspace().conflict).toBe(rejectedLine);
    await act(async () => {
      view.workspace().reloadAfterConflict();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(view.workspace().conflict).toBeNull();
    expect(view.workspace().conflictReloads).toBe(1);
    expect(of("/snapshot")).toEqual([]);
    expect(view.workspace().snapshotRefusal).toBeNull();
  });

  it("the receipt comes before the session's render: no read of a null session, Send stays busy, the read of the new session starts after the render and frees it", async () => {
    const world = makeWorld();
    serve(world);
    const view = coldView();
    const { sent } = await firstSend(view);
    expect(nullReads()).toEqual([]);
    expect(of("/snapshot")).toEqual([]);
    expect(view.conversation().sending).toBe(true);
    world.hold = true;
    await act(async () => {
      view.arrive(SID);
    });
    await waitFor(() => expect(of(`/sessions/${SID}/snapshot`).length).toBeGreaterThan(0));
    expect(view.conversation().sending).toBe(true);
    world.hold = false;
    await act(async () => {
      world.holds.splice(0).forEach((release) => release());
    });
    expect(await sent).toBe(true);
    await waitFor(() => expect(view.conversation().sending).toBe(false));
    expect(findAffordanceOf(view.workspace().snapshot)?.reason_code).toBe("AI_NATIVE_REASON_TASK_BUSY");
    expect(nullReads()).toEqual([]);
  });

  it("the session's render never comes: the composer frees at the bound, with no read sent", async () => {
    READ_AFTER_RECEIPT.boundMs = 200;
    serve(makeWorld());
    const view = coldView();
    const { sent } = await firstSend(view);
    expect(view.conversation().sending).toBe(true);
    await act(async () => {
      expect(await sent).toBe(true);
    });
    await waitFor(() => expect(view.conversation().sending).toBe(false));
    expect(of("/snapshot")).toEqual([]);
  });
});

/* --------------------------------------------------------------------- F35 */

const DRAFT = { draft_id: "dr_child", head: { revision_id: "rev_head", source_digest: `sha256:${"a".repeat(64)}` } } as unknown as AiNativeDraft;
const validation = (outcome: "PASS" | "FAIL", overrides: Partial<AiNativeValidation> = {}) =>
  ({ validation_id: "val_1", draft_id: DRAFT.draft_id, revision_id: DRAFT.head.revision_id, source_digest: DRAFT.head.source_digest, outcome, expired: false, statement: "checked", upstream_gates: null, ...overrides }) as unknown as AiNativeValidation;
const closed = (patch: Partial<ActionAffordance> = {}) =>
  affordance({ action_id: "authoring.validate", target_ref: "rev_head", enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "already checked · rgate_1 on these bytes", effect_class: "PREVIEW_CANDIDATE", ...patch });

function checkRow(checkAffordance: ActionAffordance | null, latest: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => latest()),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CheckCandidateRow actor="usr_a" workspaceKey="ws1" draft={DRAFT} sessionId={SID} sessionDraft checkAffordance={checkAffordance} onChecked={() => undefined} />
    </QueryClientProvider>,
  );
}
const latestAnswer = (record: AiNativeValidation | null) => json(200, { schema_version: "ai_native.validation_latest.v1", draft_id: DRAFT.draft_id, revision_id: DRAFT.head.revision_id, source_digest: DRAFT.head.source_digest, validation: record, etag: "\"v\"" });
const checkReason = () => document.querySelector("[data-check-candidate] [data-reason]")?.textContent ?? "";

describe("S12-P29 · a caller past the gate never no-ops silently", () => {
  it("a send while another is being read starts nothing, answers false, and leaves a typed line for the composer; the next send clears it", async () => {
    const world = makeWorld({ message: () => json(202, RECEIPT) });
    serve(world);
    let held: ConversationValue | null = null;
    const Capture = () => {
      held = useConversation();
      return null;
    };
    const conversation = () => held as unknown as ConversationValue;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WorkspaceProvider actor="@probe" sessionId={SID}>
            <ConversationProvider EventSourceImpl={FakeEventSource as unknown as typeof EventSource}>
              <Capture />
            </ConversationProvider>
          </WorkspaceProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(of("/snapshot").length).toBeGreaterThan(0));
    await waitFor(() => expect(of("/activity").length).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    world.hold = true;
    let first: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      first = conversation().sendMessage("one", []);
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await waitFor(() => expect(conversation().sending).toBe(true));
    let second: boolean | null = null;
    await act(async () => {
      second = await conversation().sendMessage("two", []);
    });
    expect(second).toBe(false);
    expect(of("/messages")).toHaveLength(1);
    await waitFor(() => expect(conversation().sendRefusal?.code).toBe("SEND_IN_FLIGHT"));
    expect(conversation().sendRefusal?.message).toContain("nothing new went out");
    world.hold = false;
    await act(async () => {
      world.holds.splice(0).forEach((release) => release());
      await first;
    });
    await expect(first).resolves.toBe(true);
    await waitFor(() => expect(conversation().sending).toBe(false));
    expect(conversation().sendRefusal?.code).toBe("SEND_IN_FLIGHT");
    await act(async () => {
      await conversation().sendMessage("three", []);
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(2));
    expect(conversation().sendRefusal).toBeNull();
  });
});

describe("S12-P29A F35 · a closed Check on 06 says what to do", () => {
  it("PASS on these bytes: the row names the check and the next step; the server's reason stays in the details", async () => {
    checkRow(closed(), () => latestAnswer(validation("PASS")));
    await waitFor(() => expect(checkReason()).toBe("Check candidate · already checked · PASS on these bytes · next: Register"));
    expect(screen.getByRole("button", { name: "Check candidate" })).toHaveProperty("disabled", true);
    const details = document.querySelector("[data-check-candidate] [data-reason-detail]");
    expect(details?.textContent).toContain("already checked · rgate_1 on these bytes");
  });

  it("FAIL on these bytes: the row says to change the draft", async () => {
    checkRow(closed(), () => latestAnswer(validation("FAIL")));
    await waitFor(() => expect(checkReason()).toBe("Check candidate · already checked · FAIL on these bytes · next: change the draft, then check the new revision"));
  });

  it("no record in hand: the server's generic words stand, with its detail; nothing is inferred", async () => {
    checkRow(closed(), () => latestAnswer(null));
    await waitFor(() => expect(document.querySelector("[data-check-candidate]")?.textContent).toContain("NOT_RUN"));
    expect(checkReason()).toBe(`Check candidate · ${reasonText("AI_NATIVE_REASON_NOT_IN_PHASE")}`);
    expect(document.querySelector("[data-check-candidate] [data-reason-detail]")?.textContent).toContain("already checked · rgate_1 on these bytes");
  });

  it("the row opens on the server's word, not on the record's: an enabled row stays a Check even with a PASS record", async () => {
    checkRow(affordance({ action_id: "authoring.validate", target_ref: "rev_head", effect_class: "PREVIEW_CANDIDATE" }), () => latestAnswer(validation("PASS")));
    await waitFor(() => expect(document.querySelector("[data-check-candidate]")?.textContent).toContain("PASS"));
    expect(screen.getByRole("button", { name: "Check candidate" })).toHaveProperty("disabled", false);
    expect(checkReason()).toBe("");
  });

  it("another closed reason keeps its own sentence", async () => {
    checkRow(closed({ reason_code: "AI_NATIVE_REASON_HEAD_REGISTERED", reason_detail: "registered bytes · av_1 · read-only" }), () => latestAnswer(validation("PASS")));
    await waitFor(() => expect(document.querySelector("[data-check-candidate]")?.textContent).toContain("PASS"));
    expect(checkReason()).toBe(`Check candidate · ${reasonText("AI_NATIVE_REASON_HEAD_REGISTERED")}`);
  });

});

/* --------------------------------------------------------------------- F57 */

describe("S12-P29A F57 · the module says why it is off", () => {
  const off = () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(404, { error: { code: "AI_NATIVE_NOT_ENABLED", message: "not enabled" }, request_id: "req-off" })),
    );
  };
  const renderRoute = (path: string) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it.each(["/research/quantbt/ai-native", "/research/quantbt/ai-native/start", sessionPath(SID), `/research/quantbt/ai-native/next/${SID}`])("%s: the server's AI_NATIVE_NOT_ENABLED reads as a switch on this server, never as the reader's workspace", async (path) => {
    off();
    renderRoute(path);
    await screen.findByText(AI_NATIVE_COPY.moduleOff);
    const notice = document.querySelector("[data-research-notice]") as HTMLElement;
    expect(notice.querySelector("[data-notice-sentence]")?.getAttribute("title")).toBe("AI_NATIVE_NOT_ENABLED · not enabled · request_id req-off");
    expect(document.body.textContent).not.toMatch(/your current workspace/);
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(notice.querySelector("button")).toBeNull();
  });

  it("a part of AI Native switched off keeps its own sentence: the module-off words belong to AI_NATIVE_NOT_ENABLED", async () => {
    const { toAiNativeRefusal } = await import("../api/aiNativeRefusal");
    const { PortalApiError } = await import("../../../lib/api");
    expect(toAiNativeRefusal(new PortalApiError("off", 404, "AI_NATIVE_NOT_ENABLED", null)).message).toBe(AI_NATIVE_COPY.moduleOff);
    expect(toAiNativeRefusal(new PortalApiError("off", 404, "AI_NATIVE_DRAFTS_NOT_ENABLED", null)).message).toBe(AI_NATIVE_COPY.notEnabled);
  });
});
