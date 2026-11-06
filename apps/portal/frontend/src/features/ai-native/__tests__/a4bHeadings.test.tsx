/**
 * A4-B · QA-03 / F77 (DX-477): the heading outline of 00–06.
 *
 * UI_FIXTURE lane (fetch stubs, jsdom): each focus is mounted through the module, as the Portal shell mounts it, and the test
 * reads the outline the document gives a screen reader: one h1 (the module, the shell draws none), one h2 per focus with the
 * name its header shows, h3 only for the panes (01–06) and the cards (00), each pane landmark named by its own heading, and no
 * level skipped. Nothing here is a real-lane receipt; `qe-a4b-a11y-headings` reads the same outline on the cell.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule, MODULE_HEADING } from "../AiNativeModule";
import { LOOP_MAP_HEADING } from "../screens/LoopMap";
import { json, listPage, session, SID, snapshot } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_a4b" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const ROOT = "/research/quantbt/ai-native";

function serve() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/snapshot")) return json(200, snapshot());
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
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

/** The document outline, in DOM order, as `h<level> <text>`. */
function outline(): string[] {
  return [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((node) => `${node.tagName.toLowerCase()} ${(node.textContent ?? "").trim()}`);
}

/** The levels never skip downwards (axe `heading-order`): each heading is at most one level below the one before it. */
function skips(): string[] {
  const levels = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((node) => Number(node.tagName.slice(1)));
  return levels.flatMap((level, index) => (index > 0 && level > levels[index - 1]! + 1 ? [`h${levels[index - 1]} → h${level}`] : []));
}

const FOCUSES: ReadonlyArray<readonly [string, string, string]> = [
  ["01 Start Research", `${ROOT}/s/${SID}`, "Start research"],
  ["02 Write Indicator", `${ROOT}/write/${SID}`, "Write indicator"],
  ["03 Refine Candidate", `${ROOT}/refine/${SID}`, "Refine candidate"],
  ["04 Verify with QuantBT", `${ROOT}/verify/${SID}`, "Verify with QuantBT"],
  ["05 Read Results", `${ROOT}/read-results/${SID}`, "Read Results"],
  ["06 Next Version", `${ROOT}/next/${SID}`, "Next version"],
];

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("A4-B · F77 heading outline", () => {
  it("00 Loop Map: one h1 (the module), the h2 Loop Map, and its cards as h3, no level skipped", async () => {
    serve();
    renderAt(ROOT);
    await waitFor(() => expect(document.querySelector('[data-screen="00 Loop Map"]')).not.toBeNull());
    expect(screen.getAllByRole("heading", { level: 1 }).map((node) => node.textContent)).toEqual([MODULE_HEADING]);
    const root = document.querySelector('[data-screen="00 Loop Map"]') as HTMLElement;
    expect([...root.querySelectorAll("h2")].map((node) => node.textContent)).toEqual([LOOP_MAP_HEADING]);
    expect(outline()).toEqual(expect.arrayContaining(["h3 Start a conversation", "h3 Discuss a run", "h3 Explore capabilities", "h3 Your work", "h3 Resume"]));
    expect(outline()[0]).toBe(`h1 ${MODULE_HEADING}`);
    expect(outline()[1]).toBe(`h2 ${LOOP_MAP_HEADING}`);
    expect(skips()).toEqual([]);
  });

  for (const [screenId, path, title] of FOCUSES) {
    it(`${screenId}: one h1, the h2 "${title}" in the shell header, the three panes as h3 naming their landmarks`, async () => {
      serve();
      renderAt(path);
      await waitFor(() => expect(document.querySelector(`[data-screen="${screenId}"]`)).not.toBeNull());
      expect(screen.getAllByRole("heading", { level: 1 }).map((node) => node.textContent)).toEqual([MODULE_HEADING]);
      const root = document.querySelector(`[data-screen="${screenId}"]`) as HTMLElement;
      expect([...root.querySelectorAll("h2")].map((node) => node.textContent)).toEqual([title]);
      expect(root.querySelector("h2")!.closest("header")).not.toBeNull();
      expect(outline().filter((line) => line.startsWith("h3 "))).toEqual(expect.arrayContaining(["h3 Layers and tools", "h3 Chart and dock", "h3 Agent"]));
      /* The landmarks keep the names they had (aria-label before), now from their headings. */
      expect(screen.getByRole("complementary", { name: "Layers and tools" }).getAttribute("aria-labelledby")).toBe(root.querySelector('[data-pane-heading]')!.id);
      expect(screen.getByRole("region", { name: "Chart and dock" })).toBeTruthy();
      expect(screen.getByRole("complementary", { name: "Agent" })).toBeTruthy();
      expect(skips()).toEqual([]);
    });
  }
});

/* A4-B follow-up (UXB-T015; F86): the bypass link is the first stop inside the shell and lands on the composer. */
describe("A4-B · Skip to conversation", () => {
  it("01: the link is the shell's first focusable, points at the Agent panel and focuses the composer; no tab index anywhere", async () => {
    serve();
    renderAt(`${ROOT}/s/${SID}`);
    await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
    const root = document.querySelector('[data-screen="01 Start Research"]') as HTMLElement;
    const link = screen.getByRole("link", { name: "Skip to conversation" });
    expect(link.getAttribute("href")).toBe("#an-agent-panel");
    expect(link.className).toContain("portal-skip-link");
    expect(root.querySelector("a, button, input, select, textarea")).toBe(link);
    expect(document.getElementById("an-agent-panel")).not.toBeNull();
    const composer = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.click(link);
    await waitFor(() => expect(document.activeElement).toBe(composer));
  });

  it("01: with the Activity tab open the composer stays under the agent column and the link still focuses it", async () => {
    serve();
    renderAt(`${ROOT}/s/${SID}`);
    const composer = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Activity" }).getAttribute("aria-selected")).toBe("true"));
    fireEvent.click(screen.getByRole("link", { name: "Skip to conversation" }));
    await waitFor(() => expect(document.activeElement).toBe(composer));
  });
});
