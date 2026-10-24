/**
 * S9-F12-A · the frontend half of the ANX-09 fix round. Each block failed on
 * the S8 SHA-record tree (7fa9910b + S9 wave 1) before its fix:
 * - F12-A1-4: 05 Read results on an unknown session and with the flag off
 *   renders the one neutral panel (no hook-order crash, no console error).
 * - F12-Q2-1 / F12-A1-5: a disabled hunk step states its local reason.
 * - F12-A1-1…3: the dock and agent tabpanels hold a focusable control of
 *   their own (no tabindex) and the rendered code is not its own scroll region.
 * - F6-22: the unbound range note on 01 carries its whole sentence as title.
 * - F5-34: the dock head and the 05 window chip wrap at 1280 instead of
 *   clipping at the dock's right edge (stylesheet; jsdom has no layout).
 * - F7-07 / BR-58: an upstream 502 (F12-B) is its own refusal kind: the
 *   bad-gateway words, unavailable, retryable; the code and the native
 *   status ride along unchanged.
 * - Q-1 (lead answer, a check, no fix): on 01 without a provider axis the
 *   Activity list carries the tab's one polite region and renders on a cold
 *   session; no tab ever has two.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { PortalApiError } from "../../../lib/api";
import { AuthoringApiError } from "../api/authoringClient";
import { AI_NATIVE_COPY, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { DiffView } from "../screens/DiffView";
import { RANGE_REASON } from "../screens/StartResearch";
import { LOCAL_DISABLED_REASON } from "../state/disabledReason";
import { json, listPage, session } from "./fixtures";

const UNKNOWN_SID = "ses_bbbbbbbbbbbbbbbbbbbb";

function serveAll(status: number, code: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json(status, { error: { code, message: "x" }, request_id: "req-f12a" })),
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

/** The last declaration of `property` in aiNative.css among single-selector rules whose selector matches `selector` (cascade order; jsdom has no layout). */
function lastDeclaration(selector: RegExp, property: string): string | undefined {
  const css = readFileSync(join(__dirname, "..", "aiNative.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, head]) => !head.includes(",") && selector.test(head.trim()));
  return rules
    .flatMap(([, , body]) => [...body.matchAll(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "g"))].map((m) => m[1].trim()))
    .at(-1);
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  consoleError.mockRestore();
  vi.unstubAllGlobals();
});

describe("F12-A1-4 · 05 Read results keeps its hook order before the neutral panel", () => {
  it("an unknown session renders the neutral not-found panel, with no console error", async () => {
    serveAll(404, "AI_NATIVE_SESSION_NOT_FOUND");
    renderAt(`/research/quantbt/ai-native/read-results/${UNKNOWN_SID}`);
    expect(await screen.findByText("Back to the Loop Map")).toBeTruthy();
    expect(screen.getByText("AI Native session")).toBeTruthy();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("the flag off renders the neutral not-enabled panel, with no console error", async () => {
    serveAll(404, "AI_NATIVE_NOT_ENABLED");
    renderAt(`/research/quantbt/ai-native/read-results/${UNKNOWN_SID}`);
    expect(await screen.findByText(AI_NATIVE_COPY.notEnabled)).toBeTruthy();
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe("F12-Q2-1 / F12-A1-5 · a disabled control states its reason", () => {
  it("the hunk steps say they are at the first or the last hunk", () => {
    render(<DiffView before={"a\nb\nc\nd\ne\n"} after={"A\nb\nc\nd\nE\n"} beforeLabel="dr_a" afterLabel="dr_b" />);
    const previous = screen.getByRole("button", { name: "previous hunk" });
    const next = screen.getByRole("button", { name: "next hunk" });
    expect(previous.hasAttribute("disabled")).toBe(true);
    expect(previous.getAttribute("title")).toBe(LOCAL_DISABLED_REASON.firstHunk);
    expect(next.hasAttribute("disabled")).toBe(false);
    expect(next.getAttribute("title")).toBeNull();
    fireEvent.click(next);
    expect(next.hasAttribute("disabled")).toBe(true);
    expect(next.getAttribute("title")).toBe(LOCAL_DISABLED_REASON.lastHunk);
    expect(previous.getAttribute("title")).toBeNull();
  });
});

describe("F12-A1-1…3 · scroll regions reachable by keyboard without tabindex", () => {
  it("the dock and agent tabpanels each end with a control that returns focus to their active tab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.startsWith("/api/v1/research/datasets") ? json(404, {}) : json(200, listPage([session()])))),
    );
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByRole("textbox", { name: "Message" });
    for (const [panelId, tabList] of [["an-dock-panel", "Dock"], ["an-agent-panel", "Agent"]] as const) {
      const panel = document.getElementById(panelId) as HTMLElement;
      const control = panel.querySelector<HTMLButtonElement>("[data-panel-return]");
      expect(control, panelId).not.toBeNull();
      expect(control?.tagName).toBe("BUTTON");
      expect(control?.hasAttribute("disabled")).toBe(false);
      fireEvent.click(control as HTMLButtonElement);
      const active = screen.getByRole("tablist", { name: tabList }).querySelector('[aria-selected="true"]');
      expect(document.activeElement).toBe(active);
    }
    expect(document.querySelector("[tabindex]")).toBeNull();
  });

  it("the rendered code block is not a scroll container of its own (the panel around it scrolls)", () => {
    expect(lastDeclaration(/\.an-code$/, "overflow")).toBe("visible");
    expect(lastDeclaration(/\.an-code$/, "max-height")).toBe("none");
  });
});

describe("F6-22 · 01 unbound range note", () => {
  it("carries its whole sentence as title, so the ellipsis at 1280 never hides the reason", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.startsWith("/api/v1/research/datasets") ? json(404, {}) : json(200, listPage([session()])))),
    );
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByRole("textbox", { name: "Message" });
    const note = document.querySelector<HTMLElement>("[data-range-bar] [data-reason]");
    expect(note?.textContent).toBe(RANGE_REASON);
    expect(note?.getAttribute("title")).toBe(RANGE_REASON);
  });
});

describe("F5-34 · the dock head wraps at 1280", () => {
  it("the dock head wraps and its status shrinks and wraps instead of clipping; the 05 window chip wraps in the results head", () => {
    expect(lastDeclaration(/\.an-dock > \.an-tabs$/, "flex-wrap")).toBe("wrap");
    expect(lastDeclaration(/\.an-dock-status$/, "min-width")).toBe("0");
    expect(lastDeclaration(/\.an-dock-status$/, "white-space")).toBe("normal");
    expect(lastDeclaration(/\.an-dock-status$/, "overflow-wrap")).toBe("anywhere");
    expect(lastDeclaration(/\[data-window-chip\]$/, "white-space")).toBe("normal");
    expect(lastDeclaration(/\[data-window-chip\]$/, "overflow-wrap")).toBe("anywhere");
  });
});

describe("F7-07 / BR-58 · the 502 refusal kind", () => {
  it("an upstream 502 reads the bad-gateway words, unavailable and retryable, whatever the code's own kind", () => {
    for (const code of ["VALIDATION_UNAVAILABLE", "REGISTRATION_UPSTREAM_REFUSED"]) {
      const refusal = toAiNativeRefusal(new AuthoringApiError("bad gateway", 502, code, "req-502", { native_code: "RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE", native_status: 502 }, null));
      expect(refusal, code).toMatchObject({ code, status: 502, state: "unavailable", mayRetry: true, notFound: false, notEnabled: false, conflict: null });
      expect(refusal.message).toBe(AI_NATIVE_COPY.badGateway);
      expect(refusal.detail).toBe("bad gateway");
    }
    expect(toAiNativeRefusal(new PortalApiError("x", 502, null, null))).toMatchObject({ state: "unavailable", mayRetry: true, message: AI_NATIVE_COPY.badGateway });
  });

  it("a 503 keeps its S8 words and a 4xx upstream refusal stays terminal", () => {
    expect(toAiNativeRefusal(new PortalApiError("busy", 503, "VALIDATION_UNAVAILABLE", null))).toMatchObject({ state: "unavailable", message: AI_NATIVE_COPY.unavailable });
    expect(toAiNativeRefusal(new PortalApiError("no", 422, "REGISTRATION_UPSTREAM_REFUSED", null))).toMatchObject({ state: "terminal", mayRetry: false });
  });
});

describe("Q-1 · 01 live region without a provider axis (check)", () => {
  // S10-A1 (F13-01, DX-296): the one region is now the screen's always-mounted region on every tab; the list is a plain list.
  it("a cold session has exactly one polite region on every tab, and the Activity list is not a second one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.startsWith("/api/v1/research/datasets") ? json(404, {}) : json(200, listPage([session()])))),
    );
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByRole("textbox", { name: "Message" });
    const polite = () => document.querySelectorAll('[aria-live="polite"]').length;
    expect(polite()).toBe(1);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const list = document.querySelector<HTMLElement>("[data-activity-list]");
    expect(list?.getAttribute("aria-live")).toBeNull();
    expect(list?.textContent).toContain("waiting for input");
    expect(polite()).toBe(1);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(polite()).toBe(1);
  });
});
