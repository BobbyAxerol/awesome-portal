/**
 * 00 Loop Map and 01 Start research against mocked same-origin reads:
 * GET creates nothing (00-A02), empty is not a failure (00-A11), the flag-off
 * 404 is one neutral panel, the composer draft survives a remount, the
 * first Send creates the session before it posts the message (also in an
 * empty workspace, DX-28), a reload restores the user's text (DX-29), Retry
 * turn asks for a new attempt (DX-30), a busy task disables Send and offers
 * Stop (DX-37), the data selection pins clock and range (DX-32), and the
 * chart chip sits on its own strip under the toolbar (N2).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { AI_NATIVE_COPY } from "../api/aiNativeRefusal";
import { draftStorageKey } from "../state/ConversationStore";
import { affordance, AGENT_TRN, ev, json, listPage, session, snapshot, SID, TID, TRN, ATT } from "./fixtures";
import { coldEntryDoc } from "./s11B1Fixtures"; // S12-P24

type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

const CATALOG = {
  schema_version: "research.dataset-catalog.v1",
  coverage_rule: "month partitions",
  datasets: [
    {
      dataset_id: "crypto-binance-1m",
      venue: "Binance futures 1m candles",
      availability: "available",
      unavailable_reason: null,
      source_class: "historical",
      usage_scopes: ["research"],
      excluded_scopes: [],
      source_timezone: "UTC",
      calendar_policy: "CRYPTO_24_7",
      timeframes: ["1h", "4h", "1d"],
      symbols: { state: "PUBLISHED", reason: null, total: 1, truncated: false, items: [{ symbol: "BTCUSDT", contract_kind: "PERPETUAL", coverage: null }] },
    },
  ],
};

let calls: { url: string; method: string; body: unknown }[] = [];

function mockFetch(handler: Handler) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: (init?.method ?? "GET").toUpperCase(), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return handler(url, init);
    }),
  );
}

function renderAt(path: string) {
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

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("00 Loop Map", () => {
  it("lists readable sessions with Resume links and writes nothing on open", async () => {
    mockFetch((url) => (url.startsWith("/api/v1/quantbt/ai-native/sessions") ? json(200, listPage([session()]), { ETag: "\"list-1\"" }) : json(404, {})));
    renderAt("/research/quantbt/ai-native");
    expect(await screen.findByText("Gate timing question")).toBeTruthy();
    const resume = screen.getByRole("link", { name: "Resume →" });
    expect(resume.getAttribute("href")).toBe(`/research/quantbt/ai-native/s/${SID}`);
    expect(screen.getByText(/turns 3 · tasks active 1 · questions open 0/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Start a conversation" }).getAttribute("href")).toBe("/research/quantbt/ai-native/start");
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("shows an empty workspace as empty, not as a failure", async () => {
    mockFetch(() => json(200, listPage([])));
    renderAt("/research/quantbt/ai-native");
    expect(await screen.findByText("empty · not a failure")).toBeTruthy();
    expect(screen.getByText(/No research in this workspace yet/)).toBeTruthy();
  });

  it("keeps Start usable when the session list fails, with a typed state in its card", async () => {
    mockFetch(() => json(503, { error: { code: "AI_NATIVE_SESSION_UNAVAILABLE", message: "pool exhausted" }, request_id: "req-1" }));
    renderAt("/research/quantbt/ai-native");
    // S12-P4B: the Loop counts card (loop/summary) is its own typed state too; the Sessions card keeps its own.
    await waitFor(() => expect(document.querySelector("[data-resume]")?.textContent).toContain(AI_NATIVE_COPY.unavailable));
    expect(screen.getByRole("link", { name: "Start a conversation" })).toBeTruthy();
  });

  it("renders one neutral unavailable panel when the feature flag is off", async () => {
    mockFetch(() => json(404, { error: { code: "AI_NATIVE_NOT_ENABLED", message: "not enabled" }, request_id: "req-2" }));
    renderAt("/research/quantbt/ai-native/start");
    expect(await screen.findByText(AI_NATIVE_COPY.notEnabled)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  });
});

describe("01 Start research", () => {
  it("keeps the composer draft in this tab, keyed by actor and session, marked Unsaved", async () => {
    mockFetch((url) => (url.startsWith("/api/v1/research/datasets") ? json(200, CATALOG) : json(200, listPage([session()]))));
    const first = renderAt("/research/quantbt/ai-native/start");
    const box = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Why does the gate fire late?" } });
    expect(window.sessionStorage.getItem(draftStorageKey("@no-principal", null))).toBe("Why does the gate fire late?");
    expect(screen.getByText(/Unsaved · kept in this tab only/)).toBeTruthy();
    await screen.findByText("crypto-binance-1m");
    first.unmount();
    renderAt("/research/quantbt/ai-native/start");
    expect(((await screen.findByRole("textbox", { name: "Message" })) as HTMLTextAreaElement).value).toBe("Why does the gate fire late?");
    await screen.findByText("crypto-binance-1m");
  });

  // S11-A1 (sweep): drafts exist; the template card's Use template opens 02 Write (drafts.create runs there), Edit brief keeps the server fact.
  // S11-F1: the server writes brief revisions on a session; before the first Send there is no session, so Edit brief says that (by design).
  it("draws the template card: Use template is the server's drafts.create row, Edit brief says the server has no brief write", async () => {
    mockFetch((url) =>
      url.startsWith("/api/v1/research/datasets") ? json(200, CATALOG) : url.includes("/drafts/cold-entry") ? json(200, coldEntryDoc()) : json(200, listPage([session()])),
    );
    renderAt("/research/quantbt/ai-native/start");
    const button = await screen.findByRole("button", { name: "Use template" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    expect(button.closest("[data-action-id]")?.getAttribute("data-action-id")).toBe("drafts.create"); // S12-P24 (QF-01-07)
    expect(screen.getByText(/Edit brief · no session yet · the first Send creates the session; a brief is saved on it/)).toBeTruthy(); // S11-F1
    expect(screen.queryByText(/ANX-04/)).toBeNull();
    await screen.findByText("crypto-binance-1m");
  });

  it("keeps Send usable in an empty workspace and names the workspace the list page published (DX-28)", async () => {
    mockFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (method === "POST" && url === "/api/v1/quantbt/ai-native/sessions") {
        return json(201, { schema_version: "ai_native.session_create.v1", session: session({ workspace_id: "ws-empty", task_state: null }), replayed: false });
      }
      if (method === "POST") return json(503, { error: { code: "AI_NATIVE_SESSION_UNAVAILABLE", message: "later" }, request_id: "req-5" });
      if (url.includes("/snapshot")) return json(200, snapshot({ workspace_id: "ws-empty" }));
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      }
      return json(200, listPage([], { workspace_id: "ws-empty" }));
    });
    renderAt("/research/quantbt/ai-native/start");
    const box = await screen.findByRole("textbox", { name: "Message" });
    await screen.findByText("crypto-binance-1m");
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toHaveProperty("disabled", false);
    expect(screen.queryByText(/no workspace id/)).toBeNull();
    fireEvent.change(box, { target: { value: "first question" } });
    await act(async () => {
      fireEvent.click(send);
    });
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === "/api/v1/quantbt/ai-native/sessions")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({ workspace_id: "ws-empty", mode: "ASK" });
  });

  it("restores the user's text after a reload and retries a failed turn as a new attempt, never a new message (DX-29, DX-30, DX-35)", async () => {
    const userEvent = { ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: "cm-reload-0001", text: "Why does the gate fire late?", mode: "ASK", created_at_utc_ms: 1760000001000 }, 1), turn_id: TRN, attempt_id: null };
    const agentEvent = (event: ReturnType<typeof ev>) => ({ ...event, turn_id: AGENT_TRN });
    const items = [
      userEvent,
      agentEvent(ev("task.state_changed", { task_id: TID, from: null, to: "RUNNING", reason_code: null }, 2)),
      agentEvent(ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, 3)),
      agentEvent(ev("turn.failed", { code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: "The provider did not answer the last turn." }, 4)),
    ];
    const retryReceipt = {
      schema_version: "ai_native.turn_receipt.v1",
      replayed: false,
      turn: { turn_id: TRN, task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-reload-0001", text: "Why does the gate fire late?", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000001000, completed_at_utc_ms: 1760000001000 },
      task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 2, stopped_at_utc_ms: null },
      attempt: { attempt_id: "att_bbbbbbbbbbbbbbbbbbbb", turn_id: AGENT_TRN, ordinal: 2, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
    };
    mockFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (method === "POST" && url.endsWith("/retry")) return json(202, retryReceipt);
      if (url.includes("/snapshot")) {
        return json(
          200,
          snapshot({
            event_cursor: 4,
            axes: { ...snapshot().axes, task: "WAITING_INPUT" },
            selected: { task_id: TID, turn_id: AGENT_TRN, run_ref: null, lane: null, revision: null },
            /* DX-52: the retry target rides on turns.retry; Send names none. */
            available_actions: [affordance(), affordance({ action_id: "turns.retry", target_ref: AGENT_TRN })],
          }),
        );
      }
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: 4, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    });
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    expect(await screen.findByText("Why does the gate fire late?")).toBeTruthy();
    expect(screen.queryByText("message not in the loaded history")).toBeNull();
    await screen.findByText(/snapshot 4/);
    const retry = await screen.findByRole("button", { name: "Retry turn" });
    expect(retry).toHaveProperty("disabled", false);
    await act(async () => {
      fireEvent.click(retry);
    });
    const writes = calls.filter((call) => call.method !== "GET");
    expect(writes.map((call) => call.url)).toEqual([`/api/v1/quantbt/ai-native/turns/${AGENT_TRN}/retry`]);
    expect(Object.keys(writes[0].body as object)).toEqual(["idempotency_key"]);
  });

  it("disables Send with the server's TASK_BUSY reason while the agent answers, and offers Stop (DX-37)", async () => {
    mockFetch((url) => {
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (url.includes("/snapshot")) {
        return json(200, snapshot({
          axes: { ...snapshot().axes, task: "RUNNING" },
          selected: { task_id: TID, turn_id: AGENT_TRN, run_ref: null, lane: null, revision: null },
          available_actions: [
            affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: "task RUNNING · stop it or wait for the reply" }),
            affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "TASK_CONTROL" }),
          ],
        }));
      }
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    });
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toHaveProperty("disabled", true);
    /* DX-45: the reason sits on the composer's one reason line, linked to the button, never inside the row. */
    const line = document.getElementById(send.getAttribute("aria-describedby") as string);
    expect(line?.textContent).toContain("Send · the agent is answering · Stop it or wait for the reply");
    expect(line?.closest(".an-composer-row")).toBeNull();
    expect(screen.getByText("Send · task RUNNING · stop it or wait for the reply")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop" })).toHaveProperty("disabled", false);
  });

  it("pins the clock and a range preset through context.update (DX-32)", async () => {
    let revision = 1;
    mockFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (method === "PATCH" && url.endsWith("/context")) {
        revision += 1;
        return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: revision, manifest: snapshot().context.manifest, pinned_refs: [] });
      }
      if (url.includes("/snapshot")) return json(200, snapshot({ context: { ...snapshot().context, revision } }));
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    });
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    await act(async () => {
      fireEvent.click(await screen.findByRole("radio", { name: "crypto-binance-1m" }));
    });
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
      expected_revision: 1,
      pin: [{ ref_kind: "DATASET", ref: "crypto-binance-1m" }, { ref_kind: "CLOCK", ref: "1h" }],
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "3M" })).toHaveProperty("disabled", false));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "3M" }));
    });
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2));
    expect(calls.filter((call) => call.method === "PATCH")[1].body).toMatchObject({ pin: [{ ref_kind: "RANGE", ref: "3M" }] });
  });

  it("draws the typed chart chip on its own strip under the toolbar, never inside it (N2)", async () => {
    mockFetch((url) => (url.startsWith("/api/v1/research/datasets") ? json(200, CATALOG) : json(200, listPage([]))));
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByText("crypto-binance-1m");
    expect(document.querySelector("[data-chart-status]")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "crypto-binance-1m" }));
    const chip = screen.getByText("chart UNBOUND · no bars read");
    const toolbar = document.querySelector("[data-chart-toolbar]") as HTMLElement;
    const strip = document.querySelector("[data-chart-status]") as HTMLElement;
    expect(toolbar.contains(chip)).toBe(false);
    expect(strip.contains(chip)).toBe(true);
    expect(strip.className).toContain("an-chart-status");
    /* Directly under the toolbar, in the same centre column. */
    expect(toolbar.nextElementSibling).toBe(strip);
    const toolbarButtons = [...toolbar.querySelectorAll("button")].map((button) => button.textContent);
    expect(toolbarButtons).toEqual(expect.arrayContaining(["Indicators", "Alphas"]));
    expect(toolbarButtons).not.toContain("Focus"); // S12-P4A (QF-01-15): removed on 01
  });

  it("creates the session at the first Send, then posts the message with the same text", async () => {
    const receipt = {
      schema_version: "ai_native.turn_receipt.v1",
      replayed: false,
      turn: { turn_id: TRN, task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-hello-0001", text: "hello agent", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
      task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
      attempt: { attempt_id: ATT, turn_id: TRN, ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
    };
    mockFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (method === "POST" && url === "/api/v1/quantbt/ai-native/sessions") {
        return json(201, { schema_version: "ai_native.session_create.v1", session: session({ task_state: null }), replayed: false });
      }
      if (method === "POST" && url.endsWith("/messages")) return json(202, receipt);
      if (url.includes("/snapshot")) return json(200, snapshot(), { ETag: "\"snap-4\"" });
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    });
    renderAt("/research/quantbt/ai-native/start");
    const box = await screen.findByRole("textbox", { name: "Message" });
    await screen.findByText("crypto-binance-1m");
    fireEvent.change(box, { target: { value: "hello agent" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    expect(await screen.findByText("hello agent")).toBeTruthy();
    const writes = calls.filter((call) => call.method !== "GET");
    expect(writes.map((call) => call.url)).toEqual([
      "/api/v1/quantbt/ai-native/sessions",
      `/api/v1/quantbt/ai-native/sessions/${SID}/messages`,
    ]);
    expect(writes[0].body).toMatchObject({ workspace_id: "ws1", mode: "ASK" });
    expect(writes[1].body).toMatchObject({ text: "hello agent", mode: "ASK", context_revision: 1 });
    await waitFor(() => expect(calls.some((call) => call.url.includes("/snapshot"))).toBe(true));
    await waitFor(() => expect(window.sessionStorage.getItem(draftStorageKey("@no-principal", null))).toBeNull());
    await screen.findByText(/snapshot 4 · cursor 0/);
  });

  it("answers a reply from a stale tab (409 SUPERSEDED) with a reload notice and keeps the choice", async () => {
    const interaction = {
      schema_version: "ai_native.user_interaction.v1",
      interaction_id: "int_aaaaaaaaaaaaaaaaaaaa",
      task_id: TID,
      turn_id: TRN,
      revision: 1,
      context_revision: 1,
      kind: "clarification",
      status: "AWAITING_USER",
      title: "Choose what to check first",
      questions: [
        {
          id: "research_focus",
          type: "single_choice",
          prompt: "Which delay?",
          options: [
            { id: "gate_timing", label: "Gate timing" },
            { id: "entry_timing", label: "Entry timing" },
          ],
          allow_free_text: true,
          required: false,
        },
      ],
      effect: "CONTEXT_ONLY",
      answers: null,
      answered_at_utc_ms: null,
      created_at_utc_ms: 1760000000000,
    };
    const items = [ev("interaction.requested", { interaction }, 1)];
    mockFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (method === "POST" && url.endsWith("/reply")) {
        return json(409, { error: { code: "AI_NATIVE_INTERACTION_SUPERSEDED", message: "revision 1 is not current" }, request_id: "req-3" });
      }
      if (url.includes("/snapshot")) {
        return json(200, snapshot({ event_cursor: 1, available_actions: [affordance(), affordance({ action_id: "interactions.reply", effect_class: "CONTEXT_ONLY" })] }));
      }
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: 1, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    });
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    expect(await screen.findByText("Choose what to check first")).toBeTruthy();
    await screen.findByText(/snapshot 4/);
    const option = screen.getByRole("radio", { name: "Gate timing" });
    fireEvent.click(option);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    });
    expect(await screen.findByText("question superseded")).toBeTruthy();
    expect(screen.getByText(AI_NATIVE_COPY.superseded, { selector: "[data-reload-notice] span" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload session" })).toBeTruthy();
    /* The reader's choice is still on the card. */
    expect(screen.getByRole("radio", { name: "Gate timing" }).getAttribute("aria-checked")).toBe("true");
    const reply = calls.find((call) => call.url.endsWith("/reply"));
    expect(reply?.body).toMatchObject({ revision: 1, skipped: false, answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }] });
  });
});
