/**
 * S12-P11 (w4, QE-T043 "child cursor apart"): when the mounted conversation
 * moves to another session in place (Branch → the child session, or any
 * in-module navigation between sessions), the new session's Activity is read
 * from its own start and its event stream opens at its own cursor — never at
 * the previous session's. On the cell, a branch child's reply was not shown
 * until a reload because the child's Activity read and stream reused the
 * parent's last sequence (`after_seq` = parent cursor), so every child event
 * at or below it was skipped.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { ev, idBody, json, listPage, session, SID, snapshot } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const CHILD = `ses_${idBody(4242)}`;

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
}

const parentActivity = Array.from({ length: 9 }, (_, index) =>
  ev("task.state_changed", { task_id: "tsk_aaaaaaaaaaaaaaaaaaaa", from: null, to: "COMPLETED", reason_code: null }, index + 1));

let urls: string[] = [];

function serve() {
  urls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "m", datasets: [] });
      for (const id of [SID, CHILD]) {
        if (url.startsWith(`${API}/sessions/${id}/snapshot`)) return json(200, snapshot({ session_id: id, event_cursor: id === SID ? 9 : 0 }));
        if (url.startsWith(`${API}/sessions/${id}/activity`)) {
          const items = id === SID ? parentActivity : [];
          return json(200, { schema_version: "ai_native.activity_page.v1", session_id: id, items, next_after_seq: null, has_more: false, event_cursor: items.length, as_of_utc_ms: 1 });
        }
      }
      return json(200, listPage([session(), session({ session_id: CHILD })]));
    }),
  );
}

function GoChild() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(`/research/quantbt/ai-native/s/${CHILD}`)}>
      go child
    </button>
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  serve();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("w4 · a session switch in place starts the new session's cursor from its own start", () => {
  it("reads the child's Activity from 0 and never opens the child's stream at the parent's cursor", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/research/quantbt/ai-native/s/${SID}`]}>
          <GoChild />
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    /* The parent's stream opens after its Activity, at its last sequence 9. */
    await waitFor(() => expect(FakeEventSource.instances.some((source) => source.url.includes(`/sessions/${SID}/events`) && source.url.includes("after_seq=9"))).toBe(true));

    await act(async () => {
      screen.getByRole("button", { name: "go child" }).click();
    });
    await waitFor(() => expect(urls.some((url) => url.startsWith(`${API}/sessions/${CHILD}/activity`))).toBe(true));
    await waitFor(() => expect(FakeEventSource.instances.some((source) => source.url.includes(`/sessions/${CHILD}/events`))).toBe(true));

    const childActivity = urls.filter((url) => url.startsWith(`${API}/sessions/${CHILD}/activity`));
    for (const url of childActivity) expect(url, "the child's Activity is read from its own start").not.toMatch(/after_seq=[1-9]/);
    const childStreams = FakeEventSource.instances.filter((source) => source.url.includes(`/sessions/${CHILD}/events`));
    for (const source of childStreams) expect(source.url, "the child's stream opens at the child's cursor").not.toMatch(/after_seq=[1-9]/);
  });
});
