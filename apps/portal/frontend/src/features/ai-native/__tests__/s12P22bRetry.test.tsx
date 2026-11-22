/**
 * S12-P22B (F39): a failed agent turn offers its recover card on 02, 03, 04
 * and 06 as it does on 01 and 05: the failure's label and message, what ran,
 * and `Retry turn` on the snapshot's `turns.retry` row. The button sends the
 * turn's own retry; a refused retry is drawn, never silent.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent } from "../api/types";
import { nextPath, refinePath, verifyPath, writePath } from "../routes";
import { RETRY_ABSENT } from "../screens/StartResearch";
import { affordance, AGENT_TRN, ATT, ev, json, listPage, session, SID, snapshot, TID, TRN } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const MESSAGE = "The provider did not answer the last turn.";

let calls: { url: string; method: string; body: unknown }[] = [];

const agent = (event: AiNativeEvent) => ({ ...event, turn_id: AGENT_TRN, attempt_id: ATT }) as AiNativeEvent;

function failedTurn(retryable: boolean): AiNativeEvent[] {
  return [
    { ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: "cm-p22b-0001", text: "scenario:once_then_fail", mode: "BUILD", created_at_utc_ms: 1760000001000 }, 1), turn_id: TRN, attempt_id: null } as AiNativeEvent,
    agent(ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, 2)),
    agent(ev("text.delta", { step_index: 0, block_index: 0, text: "About to summarise" }, 3)),
    agent(ev("turn.failed", { code: "PROVIDER_UNAVAILABLE", retryable, consumer_action: "NEW_ATTEMPT", side_effect_state: "TOOL_RESULTS_COMMITTED", retry_after_seconds: null, message_safe: MESSAGE }, 4)),
  ];
}

function serve(options: { retryable?: boolean; offered?: boolean; retry?: () => Response; control?: () => Response } = {}) {
  const { retryable = true, offered = true, retry = () => json(202, {}), control } = options;
  const items = failedTurn(retryable);
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === "POST" && url.endsWith("/retry")) return retry();
      if (method === "POST" && url.endsWith("/control") && control) return control();
      if (url.includes("/snapshot")) {
        return json(200, snapshot({
          event_cursor: 4,
          axes: { ...snapshot().axes, task: control ? "RUNNING" : "WAITING_INPUT" },
          selected: { task_id: TID, turn_id: AGENT_TRN, run_ref: null, lane: null, revision: null },
          available_actions: [affordance(), ...(offered ? [affordance({ action_id: "turns.retry", target_ref: AGENT_TRN })] : []), ...(control ? [affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "TASK_CONTROL" })] : [])],
        }));
      }
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: 4, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
    }),
  );
}

function open(path: string) {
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

class FakeEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener(): void {}
  removeEventListener(): void {}
  close(): void {}
}

const card = async () => {
  await waitFor(() => expect(document.querySelector("[data-recover='failed']")).not.toBeNull());
  return document.querySelector("[data-recover='failed']") as HTMLElement;
};

const SCREENS = [
  ["02 Write", writePath(SID)],
  ["03 Refine", refinePath(SID)],
  ["04 Verify", verifyPath(SID)],
  ["06 Next", nextPath(SID)],
] as const;

describe.each(SCREENS)("S12-P22B F39 · %s after a failed turn", (_name, path) => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.stubGlobal("EventSource", FakeEventSource);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("draws the failure's label, the server's message and Retry turn, which sends the turn's own retry", async () => {
    serve();
    open(path);
    const recover = await card();
    expect(within(recover).getByText("provider unavailable")).toBeTruthy();
    expect(within(recover).getByText(MESSAGE)).toBeTruthy();
    const retry = await within(recover).findByRole("button", { name: "Retry turn" });
    await waitFor(() => expect(retry).toHaveProperty("disabled", false));
    await act(async () => {
      fireEvent.click(retry);
    });
    const writes = calls.filter((call) => call.method !== "GET");
    expect(writes.map((call) => call.url)).toEqual([`${API}/turns/${AGENT_TRN}/retry`]);
    expect(Object.keys(writes[0].body as object)).toEqual(["idempotency_key"]);
  });

  it("draws a refused Stop: the server's answer is on the screen, nothing is silent", async () => {
    serve({ control: () => json(409, { error: { code: "AI_NATIVE_TASK_NOT_RUNNING", message: "The task already ended." }, request_id: "r9" }) });
    open(path);
    const stop = await waitFor(() => {
      const button = [...document.querySelectorAll("button")].find((item) => item.textContent === "Stop") as HTMLButtonElement | undefined;
      expect(button?.disabled).toBe(false);
      return button as HTMLButtonElement;
    });
    await act(async () => {
      fireEvent.click(stop);
    });
    await waitFor(() => expect(calls.filter((call) => call.url.endsWith("/control"))).toHaveLength(1));
    await waitFor(() => expect(document.querySelector(".an-banner[role='alert']")?.textContent).toContain("This changed since it was read"));
  });

  it("draws a refused retry in the action banner (S12-P23 F46: the composer's line keeps a text a retry does not have)", async () => {
    serve({ retry: () => json(409, { error: { code: "AI_NATIVE_TURN_NOT_RETRYABLE", message: "The turn already has a newer attempt." }, request_id: "r9" }) });
    open(path);
    const recover = await card();
    const retry = await within(recover).findByRole("button", { name: "Retry turn" });
    await waitFor(() => expect(retry).toHaveProperty("disabled", false));
    await act(async () => {
      fireEvent.click(retry);
    });
    await waitFor(() => expect(document.querySelector(".an-banner[role='alert']")?.textContent).toContain("This turn can no longer be"));
  });

  it("names why Retry turn is disabled: the provider's not retryable, and the session's absent row", async () => {
    serve({ retryable: false });
    const first = open(path);
    const notRetryable = await within(await card()).findByRole("button", { name: "Retry turn" });
    expect(notRetryable).toHaveProperty("disabled", true);
    await waitFor(() => expect(document.getElementById(notRetryable.getAttribute("aria-describedby") as string)?.textContent).toContain("the provider marked this turn as not retryable"));
    first.unmount();
    serve({ offered: false });
    open(path);
    const absent = await within(await card()).findByRole("button", { name: "Retry turn" });
    await waitFor(() => expect(document.getElementById(absent.getAttribute("aria-describedby") as string)?.textContent).toContain(RETRY_ABSENT));
    expect(absent).toHaveProperty("disabled", true);
  });
});
