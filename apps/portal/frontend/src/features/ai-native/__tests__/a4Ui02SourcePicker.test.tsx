/**
 * ANPI-P7-UI-02 (A4 integrated acceptance, IQ2) · the registered-version list of
 * 01's `Open existing alpha` picker on a long population (UI_FIXTURE lane:
 * fetch is stubbed; nothing here is a real-lane receipt).
 *
 *  - the server's first page (200 entries, total 500, a cursor) draws 50 rows
 *    and an honest count line; Previous/Next browse 50-row local windows;
 *  - `Read next server page` reads the server's next page on an explicit click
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
  it("keeps 50 rows mounted through local windows and an explicit server read; item 201 stays reachable", async () => {
    await openPicker();
    expect(count()).toBe(registeredCountLine({ start: 0, shown: 50, matching: 200, loaded: 200, total: 500, filter: "", more: true, pageCount: 1 }));
    expect(count()).toContain("500 registered in this workspace");
    expect(count()).toContain("more on the server");
    const nextWindow = within(list()).getByRole("button", { name: /^Next$/ });
    const previous = within(list()).getByRole("button", { name: /^Previous$/ });
    const nextPage = within(list()).getByRole("button", { name: "Read next server page" });
    expect(previous.getAttribute("aria-disabled")).toBe("true");
    expect(rows()[0].textContent).toContain("stress-alpha-001");
    const reads = calls.filter((call) => call.url.startsWith(`${API}/authoring/sources`)).length;
    nextWindow.focus();
    for (let start = 50; start < 200; start += 50) {
      fireEvent.click(nextWindow);
      expect(rows()).toHaveLength(REGISTERED_PAGE_SIZE);
      expect(rows()[0].textContent).toContain(`stress-alpha-${String(start + 1).padStart(3, "0")}`);
      expect(document.activeElement).toBe(nextWindow);
    }
    expect(rows()[49].textContent).toContain("stress-alpha-200");
    expect(nextWindow.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(nextWindow); // boundary guard: neither fetches nor moves
    expect(calls.filter((call) => call.url.startsWith(`${API}/authoring/sources`))).toHaveLength(reads);
    nextPage.focus();
    fireEvent.click(nextPage);
    fireEvent.click(nextPage); // one GET even before pending has rendered
    await waitFor(() => expect(count()).toContain("201 loaded"));
    expect(rows()).toHaveLength(REGISTERED_PAGE_SIZE);
    expect(rows()[0].textContent).toContain("stress-alpha-151"); // server completion keeps the local window
    expect(document.activeElement).toBe(nextPage);
    const pageReads = calls.filter((call) => call.url.includes("registered_cursor=c2"));
    expect(pageReads).toHaveLength(1);
    expect(calls.filter((call) => call.url.startsWith(`${API}/authoring/sources`)).length).toBe(reads + 1);
    fireEvent.click(nextWindow);
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("sma-regime-example"); // the built-in example after the first 200, still reachable
    expect(count()).toContain("201 loaded");
    expect(count()).toContain("2 pages read");
    expect(count()).not.toContain("more on the server");
    expect(count()).toContain("partial · 201 of 500 loaded");
    expect(count()).toContain("no further server page published");
    expect(nextPage.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(nextPage); // exhausted cursor guard
    expect(calls.filter((call) => call.url.includes("registered_cursor=c2"))).toHaveLength(1);
    fireEvent.click(previous);
    expect(rows()).toHaveLength(REGISTERED_PAGE_SIZE);
    expect(rows()[0].textContent).toContain("stress-alpha-151");
    expect(writes()).toHaveLength(0);
  });

  it("the filter narrows the loaded rows only and says so when nothing matches", async () => {
    await openPicker();
    const filter = within(list()).getByRole("searchbox");
    fireEvent.change(filter, { target: { value: "alpha-19" } });
    await waitFor(() => expect(rows().length).toBe(10)); // 190–199
    expect(count()).toContain("showing 1–10 of 10 matching loaded · 200 loaded");
    expect(count()).toContain("filter applies to loaded rows only");
    fireEvent.change(filter, { target: { value: "sma-regime" } });
    await waitFor(() => expect(rows().length).toBe(0));
    expect(list().querySelector("[data-registered-no-match]")?.textContent).toContain("more pages on the server are not searched");
    fireEvent.change(filter, { target: { value: "" } });
    await waitFor(() => expect(rows().length).toBe(REGISTERED_PAGE_SIZE));
    expect(writes()).toHaveLength(0);
  });
});
