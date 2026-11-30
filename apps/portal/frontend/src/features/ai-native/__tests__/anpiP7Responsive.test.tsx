/** ANPI-P7: reader-only compact pane switching. UI fixture/jsdom; browser geometry is checked separately. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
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


beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  serve();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("P7 compact workspace panes", () => {
  it("the conversation bypass reveals Agent before focusing and preserves its draft and scope", async () => {
    renderAt(`${ROOT}/s/${SID}`);
    const message = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    const scope = document.querySelector("[data-selected-work]")?.textContent;
    fireEvent.change(message, { target: { value: "Keep the current draft when skipping" } });
    for (const label of ["Layers & tools", "Workspace", "Agent"]) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      fireEvent.click(screen.getByRole("link", { name: "Skip to conversation" }));
      expect(document.querySelector(".an-shell")?.getAttribute("data-compact-pane")).toBe("agent");
      expect(document.activeElement).toBe(message);
      expect(message.value).toBe("Keep the current draft when skipping");
      expect(document.querySelector("[data-selected-work]")?.textContent).toBe(scope);
    }
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method && init.method !== "GET")).toHaveLength(0);
  });

  it("switches the visible pane without duplicating the conversation or losing its composer draft", async () => {
    renderAt(`${ROOT}/s/${SID}`);
    const message = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(message, { target: { value: "Keep this draft while inspecting the workspace" } });
    const originalLeft = document.querySelector(".an-left");
    const originalCentre = document.querySelector(".an-centre");
    const originalAgent = document.querySelector(".an-agent");
    const work = document.querySelector("[data-selected-work]")?.textContent;
    for (const [label, pane] of [["Agent", "agent"], ["Layers & tools", "layers"], ["Workspace", "workspace"], ["Agent", "agent"]]) {
      const pick = screen.getByRole("button", { name: label });
      fireEvent.click(pick);
      expect(pick.getAttribute("aria-pressed")).toBe("true");
      expect(document.querySelector(".an-shell")?.getAttribute("data-compact-pane")).toBe(pane);
      expect(document.querySelector(".an-left")).toBe(originalLeft);
      expect(document.querySelector(".an-centre")).toBe(originalCentre);
      expect(document.querySelector(".an-agent")).toBe(originalAgent);
      expect(document.querySelector("[data-selected-work]")?.textContent).toBe(work);
      expect(screen.getAllByRole("textbox", { name: "Message" })).toHaveLength(1);
      expect(message.value).toBe("Keep this draft while inspecting the workspace");
      expect(document.getElementById(pick.getAttribute("aria-controls")!)).toBeTruthy();
    }
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method && init.method !== "GET")).toHaveLength(0);
  });

  it("keeps desktop pane preferences and server scope untouched by the compact view choice", async () => {
    renderAt(`${ROOT}/s/${SID}`);
    await screen.findByRole("textbox", { name: "Message" });
    const saved = JSON.stringify(window.localStorage);
    const widths = [document.querySelector<HTMLElement>(".an-left")?.style.width, document.querySelector<HTMLElement>(".an-agent")?.style.width];
    fireEvent.click(screen.getByRole("button", { name: "Layers & tools" }));
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    expect([document.querySelector<HTMLElement>(".an-left")?.style.width, document.querySelector<HTMLElement>(".an-agent")?.style.width]).toEqual(widths);
    expect(JSON.stringify(window.localStorage)).toBe(saved);
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    expect(document.querySelector("[tabindex]")).toBeNull();
  });
});

describe("ANPI-N3-DOCK-01 & ANPI-N3-HIFI-01 responsive dock floor and narrow side-pane wrapping", () => {
  const css = readFileSync(join(__dirname, "..", "aiNative.css"), "utf8");

  it("lifts the short-desktop dock cap on compact viewports (<= 1023 px / 390 px) with a usable minimum height", () => {
    const compact = css.slice(css.indexOf("@media (max-width: 1023px)"));
    expect(compact).toMatch(/\.an-root \.an-dock,\s*\.an-root \.an-dock:has\(\[data-path-a-dock\]\) \{\s*min-height: 220px;\s*max-height: none;/);
    expect(compact).toMatch(/\.an-root \.an-dock-body \{\s*min-height: 140px;/);
  });

  it("sets a usable dock floor at 1280 px desktop without altering desktop clamp rules", () => {
    expect(css).toMatch(/@media \(min-width: 1024px\) and \(max-width: 1360px\) \{\s*\.an-root \.an-dock \{\s*min-height: 184px;\s*\}\s*\.an-root \.an-dock-body \{\s*padding: 6px 10px;\s*min-height: 104px;/);
  });

  it("wraps narrow side-pane tabs, layer rows, and key-value rows at <= 1360 px", () => {
    const narrow = css.slice(css.indexOf("@media (max-width: 1360px)"));
    expect(narrow).toMatch(/\.an-root \.an-left \.an-tabs,\s*\.an-root \.an-agent \.an-tabs \{\s*flex-wrap: wrap;\s*white-space: normal;/);
    expect(narrow).toMatch(/\.an-root \.an-left \.an-layer-row \{\s*flex-wrap: wrap;/);
    expect(narrow).toMatch(/\.an-root \.an-left \.an-kv \.v,[\s\S]*?white-space: normal;[\s\S]*?overflow-wrap: anywhere;/);
  });
});
