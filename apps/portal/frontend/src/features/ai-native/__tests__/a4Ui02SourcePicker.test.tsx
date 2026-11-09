/**
 * ANPI-P7-UI-02 (A4 integrated acceptance, IQ2) · the registered-version list of
 * 01's `Open existing alpha` picker on a long population (UI_FIXTURE lane:
 * fetch is stubbed; nothing here is a real-lane receipt).
 *
 *  - the server's first page (200 entries, total 500, a cursor) draws 50 rows
 *    and an honest count line; `Show 50 more` reveals the loaded rest;
 *  - once every loaded row is shown, `Next page` reads the server's next page
 *    with the cursor and appends it in the server's order (the 201st entry is
 *    the page-2 entry: the F25 / C3 boundary a client cap would have hidden);
 *  - the filter narrows loaded rows only and says so when nothing matches;
 *  - no mutation is sent by any of it.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { AI_NATIVE_START } from "../routes";
import { json, listPage, r3Sources } from "./fixtures";
import { coldEntryDoc } from "./s11B1Fixtures";
import { REGISTERED_PAGE_SIZE, registeredCountLine } from "../screens/RegisteredVersionList";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const CATALOG = { schema_version: "research.dataset-catalog.v1", datasets: [] };
type Call = { url: string; method: string };
let calls: Call[] = [];

/** `stress-alpha-001 · 1.0.0` … `stress-alpha-200 · 1.0.0` on page 1; the page-2 entry is the built-in example (F25 / C3 boundary). */
const version = (n: number) => ({ alpha_id: `stress-alpha-${String(n).padStart(3, "0")}`, alpha_version_id: `av_stress_${n}`, version_label: "1.0.0", lifecycle_state: "REGISTERED" });
const PAGE1 = Array.from({ length: 200 }, (_, i) => version(i + 1));
const PAGE2 = [{ alpha_id: "sma-regime-example", alpha_version_id: "av_sma_regime_example_1_0_0", version_label: "1.0.0", lifecycle_state: "REGISTERED" }];

function serve() {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method });
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (url.startsWith(`${API}/drafts/cold-entry`)) return json(200, coldEntryDoc());
      if (url.startsWith(`${API}/authoring/sources`)) {
        const page2 = url.includes("registered_cursor=c2");
        return json(200, {
          ...r3Sources([], []),
          etag: page2 ? '"src-p2"' : '"src-p1"',
          registered: { availability: "AVAILABLE", entries: page2 ? PAGE2 : PAGE1, total: 500, next_cursor: page2 ? null : "c2", absence: null },
        });
      }
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}

function renderStart() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[AI_NATIVE_START]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const picker = () => document.querySelector("[data-source-picker]") as HTMLElement;
const list = () => picker().querySelector("[data-registered-list]") as HTMLElement;
const rows = () => within(list()).queryAllByRole("listitem");
const count = () => (list().querySelector("[data-registered-count]") as HTMLElement).textContent ?? "";
const writes = () => calls.filter((call) => call.method !== "GET");

async function openPicker() {
  serve();
  renderStart();
  await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
  const open = await waitFor(() => {
    const button = screen.getByRole("button", { name: "Open existing alpha" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  });
  fireEvent.click(open);
  await waitFor(() => expect(list()).not.toBeNull());
  await waitFor(() => expect(rows().length).toBe(REGISTERED_PAGE_SIZE));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ANPI-P7-UI-02 · a long registered population is a bounded surface", () => {
  it("draws 50 of the 200 loaded rows with an honest count, reveals the rest 50 at a time, then reads the server's next page on one click", async () => {
    await openPicker();
    expect(count()).toBe(registeredCountLine({ shown: 50, matching: 200, loaded: 200, total: 500, filter: "", more: true, pageCount: 1 }));
    expect(count()).toContain("500 registered in this workspace");
    expect(count()).toContain("more on the server");
    expect(within(list()).queryByRole("button", { name: /Next page/ })).toBeNull(); // not before every loaded row is shown
    expect(rows()[0].textContent).toContain("stress-alpha-001");
    for (let shown = 50; shown < 200; shown += 50) {
      fireEvent.click(within(list()).getByRole("button", { name: /Show 50 more/ }));
      await waitFor(() => expect(rows().length).toBe(Math.min(200, shown + 50)));
    }
    expect(rows()[199].textContent).toContain("stress-alpha-200");
    expect(within(list()).queryByRole("button", { name: /Show/ })).toBeNull();
    const next = within(list()).getByRole("button", { name: "Next page" });
    const reads = calls.filter((call) => call.url.startsWith(`${API}/authoring/sources`)).length;
    fireEvent.click(next);
    await waitFor(() => expect(rows().length).toBe(201));
    const pageReads = calls.filter((call) => call.url.includes("registered_cursor=c2"));
    expect(pageReads).toHaveLength(1);
    expect(calls.filter((call) => call.url.startsWith(`${API}/authoring/sources`)).length).toBe(reads + 1);
    expect(rows()[200].textContent).toContain("sma-regime-example"); // the built-in example after the first 200, still reachable
    expect(count()).toContain("201 loaded");
    expect(count()).toContain("2 pages read");
    expect(count()).not.toContain("more on the server");
    expect(within(list()).queryByRole("button", { name: /Next page/ })).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it("the filter narrows the loaded rows only and says so when nothing matches", async () => {
    await openPicker();
    const filter = within(list()).getByRole("searchbox");
    fireEvent.change(filter, { target: { value: "alpha-19" } });
    await waitFor(() => expect(rows().length).toBe(10)); // 190–199
    expect(count()).toContain("showing 10 of 10 matching · 200 loaded");
    expect(count()).toContain("filter applies to loaded rows only");
    fireEvent.change(filter, { target: { value: "sma-regime" } });
    await waitFor(() => expect(rows().length).toBe(0));
    expect(list().querySelector("[data-registered-no-match]")?.textContent).toContain("more pages on the server are not searched");
    fireEvent.change(filter, { target: { value: "" } });
    await waitFor(() => expect(rows().length).toBe(REGISTERED_PAGE_SIZE));
    expect(writes()).toHaveLength(0);
  });
});
