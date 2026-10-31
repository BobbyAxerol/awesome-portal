/**
 * S12-P23 F45: a stopped turn offers its recover card on 02–06 as it does on 01: `Retry turn` on the snapshot's `turns.retry` row, and the
 * detail names who stopped it from `turn.cancelled`. F46: a refused Retry has no text to keep; it says what the server answered, on every
 * screen, and the composer's `not sent · … · your text is kept` line stays for a refused send.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent } from "../api/types";
import { nextPath, readResultsPath, refinePath, sessionPath, verifyPath, writePath } from "../routes";
import { RETRY_ABSENT } from "../screens/StartResearch";
import { affordance, AGENT_TRN, ATT, ev, json, listPage, session, SID, snapshot, TID, TRN } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";

let calls: { url: string; method: string; body: unknown }[] = [];

const agent = (event: AiNativeEvent) => ({ ...event, turn_id: AGENT_TRN, attempt_id: ATT }) as AiNativeEvent;

function stoppedTurn(requestedBy: "USER" | "POLICY"): AiNativeEvent[] {
  return [
    { ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: "cm-p23-0001", text: "scenario:long_stream", mode: "ASK", created_at_utc_ms: 1760000001000 }, 1), turn_id: TRN, attempt_id: null } as AiNativeEvent,
    agent(ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, 2)),
    agent(ev("text.delta", { step_index: 0, block_index: 0, text: "Working on a long answer" }, 3)),
    agent(ev("turn.cancelled", { requested_by: requestedBy, provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, 4)),
    agent(ev("task.state_changed", { task_id: TID, from: "RUNNING", to: "STOPPED", reason_code: requestedBy === "USER" ? "USER_STOP" : "MEMBERSHIP_REVOKED" }, 5)),
  ];
}

function failedTurn(): AiNativeEvent[] {
  return [
    ...stoppedTurn("USER").slice(0, 3),
    agent(ev("turn.failed", { code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: "The provider did not answer the last turn." }, 4)),
  ];
}

function incompatibleTurn(): AiNativeEvent[] {
  return [
    ...stoppedTurn("USER").slice(0, 1),
    agent(ev("turn.failed", { code: "PROVIDER_CONTRACT_INCOMPATIBLE", retryable: false, consumer_action: "NONE", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: "The AI provider speaks another bridge contract version; nothing was sent." }, 2)),
  ];
}

const INCOMPATIBLE_AXIS = { state: "INCOMPATIBLE", model_profile_ref: null, runtime_label: null, selection_source: null, consent_missing_classes: [] };

function serve(options: { items?: AiNativeEvent[]; offered?: boolean; retry?: () => Response; send?: () => Response; provider?: unknown } = {}) {
  const { items = stoppedTurn("USER"), offered = true, retry = () => json(202, {}), send, provider } = options;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === "POST" && url.endsWith("/retry")) return retry();
      if (method === "POST" && url.endsWith("/messages") && send) return send();
      if (url.includes("/snapshot")) {
        return json(200, snapshot({
          event_cursor: items.length,
          axes: { ...snapshot().axes, task: "STOPPED", ...(provider ? { provider } : {}) } as ReturnType<typeof snapshot>["axes"],
          selected: { task_id: TID, turn_id: AGENT_TRN, run_ref: null, lane: null, revision: null },
          available_actions: [affordance(), ...(offered ? [affordance({ action_id: "turns.retry", target_ref: AGENT_TRN })] : [])],
        }));
      }
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: items.length, as_of_utc_ms: 1 });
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

const card = async (kind: "stopped" | "failed") => {
  await waitFor(() => expect(document.querySelector(`[data-recover='${kind}']`)).not.toBeNull());
  return document.querySelector(`[data-recover='${kind}']`) as HTMLElement;
};

const SCREENS = [
  ["01 Start", sessionPath(SID)],
  ["02 Write", writePath(SID)],
  ["03 Refine", refinePath(SID)],
  ["04 Verify", verifyPath(SID)],
  ["05 Read", readResultsPath(SID)],
  ["06 Next", nextPath(SID)],
] as const;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(SCREENS)("S12-P23 F45 · %s after a stopped turn", (_name, path) => {
  it("draws one stopped card whose Retry turn sends the turn's own retry", async () => {
    serve();
    open(path);
    const recover = await card("stopped");
    expect(document.querySelectorAll("[data-recover]")).toHaveLength(1);
    expect(within(recover).getByText("agent stopped")).toBeTruthy();
    expect(within(recover).getByText("stopped by you")).toBeTruthy();
    const retry = await within(recover).findByRole("button", { name: "Retry turn" });
    await waitFor(() => expect(retry).toHaveProperty("disabled", false));
    expect(retry.closest("[data-action-id]")?.getAttribute("data-action-id")).toBe("turns.retry");
    await act(async () => {
      fireEvent.click(retry);
    });
    const writes = calls.filter((call) => call.method !== "GET");
    expect(writes.map((call) => call.url)).toEqual([`${API}/turns/${AGENT_TRN}/retry`]);
    expect(Object.keys(writes[0].body as object)).toEqual(["idempotency_key"]);
  });

  it("says who stopped the turn from the event, never `you` for a policy stop", async () => {
    serve({ items: stoppedTurn("POLICY") });
    open(path);
    const recover = await card("stopped");
    expect(within(recover).getByText("stopped by policy")).toBeTruthy();
    expect(within(recover).queryByText("stopped by you")).toBeNull();
  });

  it("names why Retry turn is disabled when the session offers no retry", async () => {
    serve({ offered: false });
    open(path);
    const retry = await within(await card("stopped")).findByRole("button", { name: "Retry turn" });
    await waitFor(() => expect(document.getElementById(retry.getAttribute("aria-describedby") as string)?.textContent).toContain(RETRY_ABSENT));
    expect(retry).toHaveProperty("disabled", true);
  });
});

describe.each(SCREENS)("S12-P23 · %s after a failure the provider marked not retryable", (_name, path) => {
  it("keeps Retry turn disabled and says why, even when the session offers the row", async () => {
    const items = failedTurn().map((event) => (event.type === "turn.failed" ? ({ ...event, payload: { ...event.payload, retryable: false } } as AiNativeEvent) : event));
    serve({ items });
    open(path);
    const retry = await within(await card("failed")).findByRole("button", { name: "Retry turn" });
    await waitFor(() => expect(document.getElementById(retry.getAttribute("aria-describedby") as string)?.textContent).toContain("the provider marked this turn as not retryable"));
    expect(retry).toHaveProperty("disabled", true);
  });
});

describe.each(SCREENS)("S12-P24 F49 · %s after a failure the provider card draws", (_name, path) => {
  const reasonOf = (button: HTMLElement) => document.getElementById(button.getAttribute("aria-describedby") as string)?.textContent;
  const providerCard = async () => {
    await waitFor(() => expect(document.querySelector("[data-provider-failure='PROVIDER_CONTRACT_INCOMPATIBLE']")).toBeTruthy());
    return document.querySelector("[data-provider-failure='PROVIDER_CONTRACT_INCOMPATIBLE']") as HTMLElement;
  };

  it("says the provider refused the retry, not that the session may offer one yet", async () => {
    serve({ items: incompatibleTurn(), provider: INCOMPATIBLE_AXIS, offered: false });
    open(path);
    const retry = await within(await providerCard()).findByRole("button", { name: "Retry turn" });
    expect(retry).toHaveProperty("disabled", true);
    expect(reasonOf(retry)).toContain("the provider marked this turn as not retryable");
    expect(reasonOf(retry)).not.toContain(RETRY_ABSENT);
  });

  it("keeps Retry turn closed when the session still lists the row", async () => {
    serve({ items: incompatibleTurn(), provider: INCOMPATIBLE_AXIS, offered: true });
    open(path);
    const retry = await within(await providerCard()).findByRole("button", { name: "Retry turn" });
    expect(retry).toHaveProperty("disabled", true);
    expect(reasonOf(retry)).toContain("the provider marked this turn as not retryable");
  });
});

describe("S12-P24 F49 · 01's next line", () => {
  it("names no retry for a turn that has none", async () => {
    serve({ items: incompatibleTurn(), provider: INCOMPATIBLE_AXIS, offered: false });
    open(sessionPath(SID));
    await waitFor(() => expect(document.body.textContent).toContain("Next: pin an alpha to open its profile · or discuss generally"));
    expect(document.body.textContent).not.toContain("Next: retry the turn");
  });
});

describe.each(SCREENS)("S12-P23 F46 · %s after a refused Retry", (_name, path) => {
  const refused = () => json(409, { error: { code: "AI_NATIVE_TURN_NOT_RETRYABLE", message: "The turn already has a newer attempt." }, request_id: "r9" });

  it.each([["stopped", stoppedTurn("USER")], ["failed", failedTurn()]] as const)("a refused Retry of a %s turn says what the server answered and keeps no text", async (kind, items) => {
    serve({ items, retry: refused });
    open(path);
    const retry = await within(await card(kind)).findByRole("button", { name: "Retry turn" });
    await waitFor(() => expect(retry).toHaveProperty("disabled", false));
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(calls.filter((call) => call.method !== "GET").map((call) => call.url)).toEqual([`${API}/turns/${AGENT_TRN}/retry`]);
    await waitFor(() => expect(document.querySelector(".an-banner[role='alert']")?.textContent).toContain("retry refused · AI_NATIVE_TURN_NOT_RETRYABLE · This turn can no longer be"));
    expect(document.querySelector("[data-send-refusal]")).toBeNull();
    expect(document.body.textContent).not.toContain("your text is kept");
  });
});

describe("S12-P23 F46 · the send line stays", () => {
  it("a refused send still reads `not sent · … · your text is kept`", async () => {
    serve({ offered: false, send: () => json(409, { error: { code: "AI_NATIVE_TURN_NOT_RETRYABLE", message: "x" }, request_id: "r9" }) });
    open(sessionPath(SID));
    await card("stopped");
    const box = document.querySelector("textarea[aria-label='Message']") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "scenario:general" } });
    const send = await waitFor(() => {
      const button = [...document.querySelectorAll("button")].find((item) => item.textContent === "Send") as HTMLButtonElement | undefined;
      expect(button?.disabled).toBe(false);
      return button as HTMLButtonElement;
    });
    await act(async () => {
      fireEvent.click(send);
    });
    await waitFor(() => expect(document.querySelector("[data-send-refusal]")?.textContent).toMatch(/^not sent · .* · your text is kept$/));
  });
});
