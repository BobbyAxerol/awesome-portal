/**
 * S11-B2 (BR-114) · a composer Send on 02 / 03 / 04 carries the screen's send
 * kind as `action_id` only while the snapshot offers that affordance enabled;
 * anywhere else, or when the affordance is absent or disabled, it is the plain
 * message it was (no `action_id`, CHAT on the server).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createActionDispatcher } from "../api/actionDispatcher";
import type { ActionAffordance } from "../api/types";
import { ConversationProvider, useConversation } from "../state/ConversationStore";
import { offeredSendAction, screenSendAction } from "../state/sendAction";
import { WorkspaceProvider } from "../state/WorkspaceStore";
import { affordance, ATT, json, listPage, session, SID, snapshot, TID, TRN } from "./fixtures";

const ROOT = "/research/quantbt/ai-native";

/** A send-kind affordance; its id is cast because the generated ActionId of this client may not name it yet. */
function kind(actionId: string, patch: Partial<ActionAffordance> = {}): ActionAffordance {
  return affordance({ action_id: actionId as unknown as ActionAffordance["action_id"], required_inputs: ["text"], ...patch });
}

class FakeEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  readyState = 0;
  constructor(readonly url: string) {}
  addEventListener(): void {}
  removeEventListener(): void {}
  close(): void {
    this.readyState = 2;
  }
}

let posts: { url: string; body: Record<string, unknown> }[] = [];

function mockFetch(actions: ActionAffordance[]) {
  posts = [];
  const receipt = {
    schema_version: "ai_native.turn_receipt.v1",
    replayed: false,
    turn: { turn_id: TRN, task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-probe-0001", text: "probe", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa",
      status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
    task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa",
      mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
    attempt: { attempt_id: ATT, turn_id: TRN, ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null,
      ended_at_utc_ms: null },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "POST" && url.endsWith("/messages")) {
        posts.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return json(202, receipt);
      }
      if (url.includes("/snapshot")) return json(200, snapshot({ available_actions: [affordance(), ...actions] }), { ETag: "\"snap-4\"" });
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    }),
  );
}

function Probe() {
  const conversation = useConversation();
  return (
    <button type="button" onClick={() => void conversation.sendMessage("probe this", [])}>
      probe send
    </button>
  );
}

async function sendFrom(path: string, actions: ActionAffordance[]): Promise<Record<string, unknown>> {
  mockFetch(actions);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path={`${ROOT}/*`}
            element={
              <WorkspaceProvider actor="@probe" sessionId={SID}>
                <ConversationProvider EventSourceImpl={FakeEventSource as unknown as typeof EventSource}>
                  <Probe />
                </ConversationProvider>
              </WorkspaceProvider>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.getQueryCache().findAll().some((query) => query.state.status === "success" && JSON.stringify(query.queryKey).includes("snapshot"))).toBe(true));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "probe send" }));
  });
  await waitFor(() => expect(posts).toHaveLength(1));
  return posts[0].body;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S11-B2 · the screen names the send kind", () => {
  it("02 → analysis.request, 03 → authoring.request, 04 → experiment.request, cold or bound; 00 / 01 / 05 / 06 → none", () => {
    expect(screenSendAction(`${ROOT}/write`)).toBe("analysis.request");
    expect(screenSendAction(`${ROOT}/write/${SID}`)).toBe("analysis.request");
    expect(screenSendAction(`${ROOT}/refine/${SID}`)).toBe("authoring.request");
    expect(screenSendAction(`${ROOT}/verify`)).toBe("experiment.request");
    for (const path of [ROOT, `${ROOT}/start`, `${ROOT}/s/${SID}`, `${ROOT}/read-results/${SID}`, `${ROOT}/next/${SID}`, `${ROOT}/writer`]) {
      expect(screenSendAction(path), path).toBeNull();
    }
  });

  it("is carried only when the snapshot lists it enabled", () => {
    expect(offeredSendAction(null, "analysis.request")).toBeNull();
    expect(offeredSendAction([affordance()], "analysis.request")).toBeNull();
    expect(offeredSendAction([kind("analysis.request", { enabled: false, reason_code: "AI_NATIVE_REASON_FLAG_OFF" })], "analysis.request")).toBeNull();
    expect(offeredSendAction([kind("authoring.request")], "analysis.request")).toBeNull();
    expect(offeredSendAction([kind("analysis.request")], "analysis.request")).toBe("analysis.request");
    expect(offeredSendAction([kind("analysis.request")], null)).toBeNull();
  });

  it("the dispatcher puts it on the send request as action_id; without it the request has no action_id", async () => {
    const api = { sendMessage: vi.fn().mockResolvedValue({ replayed: false }), retryTurn: vi.fn(), patchContext: vi.fn(), controlTask: vi.fn(), replyInteraction: vi.fn() };
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1, newKey: () => "k-s11b2-0001" });
    await dispatcher.dispatch(affordance(), { action_id: "conversation.send", sessionId: SID, text: "scan", mode: "ASK", sendAction: "analysis.request" });
    await dispatcher.dispatch(affordance(), { action_id: "conversation.send", sessionId: SID, text: "chat", mode: "ASK" });
    expect(api.sendMessage.mock.calls[0][1]).toMatchObject({ text: "scan", action_id: "analysis.request" });
    expect(api.sendMessage.mock.calls[1][1]).not.toHaveProperty("action_id");
  });
});

describe("S11-B2 · ConversationStore send plumbing", () => {
  it("02 with analysis.request enabled sends it as action_id", async () => {
    expect(await sendFrom(`${ROOT}/write/${SID}`, [kind("analysis.request"), kind("authoring.request")])).toMatchObject({ text: "probe this", action_id: "analysis.request" });
  });

  it("04 with experiment.request disabled (flag off) sends a plain message", async () => {
    const body = await sendFrom(`${ROOT}/verify/${SID}`, [kind("experiment.request", { enabled: false, reason_code: "AI_NATIVE_REASON_FLAG_OFF", reason_detail: "FEATURE_AI_NATIVE_EXPERIMENTS off" })]);
    expect(body).toMatchObject({ text: "probe this" });
    expect(body).not.toHaveProperty("action_id");
  });

  it("03 without the affordance (context v1 off) and 01 even when a kind is offered send plain messages", async () => {
    expect(await sendFrom(`${ROOT}/refine/${SID}`, [])).not.toHaveProperty("action_id");
    cleanup();
    expect(await sendFrom(`${ROOT}/s/${SID}`, [kind("analysis.request")])).not.toHaveProperty("action_id");
  });
});
