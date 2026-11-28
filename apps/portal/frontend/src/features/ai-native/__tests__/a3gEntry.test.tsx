/**
 * A3-G (A3 §12.1 B1, B2, B4; §12.2 AP-03; U-R7; P29-R6; findings F57, F58) ·
 * the ways into AI Native from outside it, and their truthful off state.
 *
 *  - B4: availability is the server's answer (`aiNativeAvailabilityGetV1`):
 *    AVAILABLE, UNAVAILABLE with its reason, or `unknown` when not answered
 *    (an older server, 401, a malformed body); one read per tab per 30 s. The
 *    sidebar, the palette, the Journey cards and the deep link draw it.
 *  - B2 / P29-R6: the `ai_native_*` Journey keys resolve to the module's entry
 *    resolver, cold, or bound to the run in scope for `ai_native_start`; they
 *    need no run; Back returns to the Journey Map.
 *  - B1 / U-R7: a Run Library row opens its own AI Native session when the
 *    reader owns it, otherwise offers `Discuss this run`, with one origins read
 *    per page carrying the screen's workspace.
 *  - AP-02: one current rail entry on the AI Native, Execution V1/V2 and
 *    `/execution/operations` routes.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lazy, Suspense } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "../../../app/CommandPalette";
import { isChunkLoadError, MODULE_ERROR_COPY, ModuleErrorBoundary } from "../../../app/ModuleErrorBoundary";
import { dataModeBanner } from "../../../lib/portalState";
import { PortalShell } from "../../../app/PortalShell";
import { PreferencesProvider } from "../../../app/preferences";
import { Sidebar } from "../../../app/Sidebar";
import { __resetPortalClientCaches } from "../../../portal/client";
import type { PortalRegistryDocument, PortalSummaryV1 } from "../../../portal/contracts";
import type { JourneyDescriptor } from "../../../research/foundationClient";
import { JourneyMap } from "../../../research/JourneyMap";
import { isAiNativeEntryKey, KNOWN_SCREEN_KEYS, needsRunToOpen, resolveJourneyCardRoute, resolveScreenRoute } from "../../../research/screenRoutes";
import { researchState } from "../../../research/state";
import { RunEntryLink, RUN_ENTRY_COPY } from "../shell/RunEntryLink";
import {
  AVAILABILITY_WORDS,
  readAiNativeAvailability,
  readRunOrigins,
  RUN_ORIGINS_OTHER_WORKSPACE,
  resetAiNativeAvailability,
  type AiNativeAvailabilityView,
  type RunOriginsView,
} from "../state/entryAvailability";
import { aiNativeEntryPath, resolveEntry, returnLinkOf } from "../state/returnContext";
import type { AiNativeRunOrigin } from "../api/types";

const ROOT = join(__dirname, "..", "..", "..", "..", "..", "..", "..");
const FIXTURES = join(ROOT, "apps/portal/registry/fixtures");
const registry: PortalRegistryDocument = JSON.parse(readFileSync(join(FIXTURES, "registry.public.json"), "utf8"));
const summary: PortalSummaryV1 = JSON.parse(readFileSync(join(FIXTURES, "summary.healthy.json"), "utf8"));
const linksDocument = JSON.parse(readFileSync(join(FIXTURES, "links.public.json"), "utf8"));
const V6 = JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures/research-foundation.journey-v6.valid.json"), "utf8")) as { descriptor: JourneyDescriptor };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const AVAILABLE = { schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP", state: "AVAILABLE", reason_code: null };
const OFF = (reason: "AI_NATIVE_NOT_ENABLED" | "AI_NATIVE_RUNTIME_OFF") => ({ ...AVAILABLE, state: "UNAVAILABLE", reason_code: reason });
const unavailable = (reason: "AI_NATIVE_NOT_ENABLED" | "AI_NATIVE_RUNTIME_OFF"): AiNativeAvailabilityView => ({ state: "unavailable", reason, words: AVAILABILITY_WORDS[reason] });

beforeEach(() => resetAiNativeAvailability());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("B4 · the availability read", () => {
  it.each([
    ["AVAILABLE", json(AVAILABLE), { state: "available" }],
    ["flag off", json(OFF("AI_NATIVE_NOT_ENABLED")), unavailable("AI_NATIVE_NOT_ENABLED")],
    ["runtime off", json(OFF("AI_NATIVE_RUNTIME_OFF")), unavailable("AI_NATIVE_RUNTIME_OFF")],
    ["the module gate's own 404", json({ error: { code: "AI_NATIVE_NOT_ENABLED", message: "x" } }, 404), unavailable("AI_NATIVE_NOT_ENABLED")],
    ["an older server without the route", json({ error: { code: "NOT_FOUND", message: "x" } }, 404), { state: "unknown", words: AVAILABILITY_WORDS.unknown }],
    ["session expired", json({ error: { code: "SESSION_REQUIRED", message: "x" } }, 401), { state: "unknown", words: AVAILABILITY_WORDS.unknown }],
    ["a body that is not the contract", json({ ...AVAILABLE, reason_code: "AI_NATIVE_RUNTIME_OFF" }), { state: "unknown", words: AVAILABILITY_WORDS.unknown }],
  ] as const)("%s", async (_label, response, view) => {
    const fetch = vi.fn(async () => response.clone());
    vi.stubGlobal("fetch", fetch);
    expect(await readAiNativeAvailability(1_000)).toEqual(view);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/v1/quantbt/ai-native/availability", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("is unknown, never available, when the network fails; reads once per 30 s and again after", async () => {
    const fetch = vi.fn(async () => { throw new TypeError("network"); });
    vi.stubGlobal("fetch", fetch);
    expect((await readAiNativeAvailability(0)).state).toBe("unknown");
    await readAiNativeAvailability(29_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await readAiNativeAvailability(30_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

});

describe("B2 / P29-R6 · Journey keys into AI Native", () => {
  const keys = ["ai_native_loop", "ai_native_start", "ai_native_write", "ai_native_refine", "ai_native_verify", "ai_native_read", "ai_native_next"];

  it("resolve cold to the module's entry resolver with the Journey as the way back, equal to aiNativeEntryPath, and need no run", () => {
    for (const key of keys) {
      expect(isAiNativeEntryKey(key)).toBe(true);
      expect(KNOWN_SCREEN_KEYS).toContain(key);
      expect(needsRunToOpen(key)).toBe(false);
      const cold = resolveJourneyCardRoute(key, null);
      expect(cold).toBe(aiNativeEntryPath(key as never, { from: "journey_map" }));
      expect(resolveScreenRoute(key)).toBe(cold);
      const entry = resolveEntry(new URLSearchParams(cold!.split("?")[1]));
      expect(entry.kind).toBe("open");
      if (entry.kind === "open") expect(returnLinkOf(entry.returnContext)).toMatchObject({ path: "/research/quantbt/journey", label: "Back to Journey Map" });
    }
    // A session-bound screen is not a Journey key: the map holds no session.
    expect(isAiNativeEntryKey("ai_native_session")).toBe(false);
    expect(resolveJourneyCardRoute("ai_native_session", null)).toBeNull();
  });

  it("bind the run in scope to Discuss a run only; every other card stays cold and returns to that run's map", () => {
    const bound = resolveJourneyCardRoute("ai_native_start", "rrun_a3g")!;
    expect(bound).toBe(aiNativeEntryPath("ai_native_start", { run: "rrun_a3g", from: "journey_map", fromRef: "rrun_a3g" }));
    const entry = resolveEntry(new URLSearchParams(bound.split("?")[1]));
    expect(entry).toMatchObject({ kind: "open", path: "/research/quantbt/ai-native/start", discussRun: "rrun_a3g" });
    if (entry.kind === "open") expect(returnLinkOf(entry.returnContext)?.path).toBe("/research/quantbt/journey?run_id=rrun_a3g");
    expect(resolveJourneyCardRoute("ai_native_read", "rrun_a3g")).not.toContain("run=");
    // A run id that is not an identifier is dropped, never carried.
    expect(resolveJourneyCardRoute("ai_native_start", "../x")).toBe(aiNativeEntryPath("ai_native_start", { from: "journey_map" }));
  });

  function draw(aiNative?: AiNativeAvailabilityView, runId: string | null = null) {
    render(
      <MemoryRouter>
        <JourneyMap descriptor={V6.descriptor} inspection={null} state={researchState({ kind: "ok", rowCount: 1 })} runId={runId} aiNative={aiNative} />
      </MemoryRouter>,
    );
  }
  const card = (id: string) => document.querySelector<HTMLElement>(`[data-card="${id}"]`)!;

  it("draws the four revision-6 cards as links that open without a run (no PICK A RUN)", () => {
    draw({ state: "available" });
    for (const [id, key] of [["ai-native-loop", "ai_native_loop"], ["ai-native-next", "ai_native_next"], ["ai-native-start", "ai_native_start"], ["ai-native-read", "ai_native_read"]]) {
      expect(card(id).tagName).toBe("A");
      expect(card(id).getAttribute("href")).toBe(resolveJourneyCardRoute(key!, null));
      expect(card(id).hasAttribute("data-card-picks-run")).toBe(false);
    }
  });

  it("binds Discuss a run to the run the map is scoped to", () => {
    draw({ state: "available" }, "rrun_a3g");
    expect(card("ai-native-start").getAttribute("href")).toBe(resolveJourneyCardRoute("ai_native_start", "rrun_a3g"));
  });

  it("with AI Native off draws every Loop card as OFF with the reason, and no link; the other cards are unchanged", () => {
    draw(unavailable("AI_NATIVE_RUNTIME_OFF"));
    for (const id of ["ai-native-loop", "ai-native-next", "ai-native-start", "ai-native-read"]) {
      expect(card(id).tagName).toBe("SPAN");
      expect(card(id).getAttribute("data-card-unreachable")).toBe("OFF");
      expect(card(id).getAttribute("aria-label")).toMatch(/: OFF$/);
      expect(card(id).getAttribute("title")).toContain(AVAILABILITY_WORDS.AI_NATIVE_RUNTIME_OFF);
    }
    expect(card("alpha-import").tagName).toBe("A");
  });

  it("not read (unknown or still loading) keeps the cards as links: the module says so if it is off", () => {
    draw({ state: "unknown", words: AVAILABILITY_WORDS.unknown });
    expect(card("ai-native-loop").tagName).toBe("A");
    cleanup();
    draw();
    expect(card("ai-native-loop").tagName).toBe("A");
  });
});

describe("B4 · the rail and the palette", () => {
  it("draw AI Native Loop as OFF with the reason as title and accessible name; other entries unchanged", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Sidebar registry={registry} options={{}} collapsed={false} runtimeOff={{ AI_NATIVE_LOOP: AVAILABILITY_WORDS.AI_NATIVE_NOT_ENABLED }} />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    const loop = within(nav).getByText("AI Native Loop").closest("a")!;
    expect(loop.getAttribute("data-runtime")).toBe("off");
    expect(loop.getAttribute("aria-label")).toBe("AI Native Loop, off on this server");
    expect(loop.getAttribute("title")).toContain("FEATURE_AI_NATIVE");
    expect(loop.querySelector("[data-runtime-badge]")?.textContent).toBe("OFF");
    expect(within(nav).getByText("QuantBT Backtest").closest("a")!.hasAttribute("data-runtime")).toBe(false);
    cleanup();
    render(
      <MemoryRouter>
        <CommandPalette registry={registry} options={{}} open onClose={() => {}} runtimeOff={{ AI_NATIVE_LOOP: AVAILABILITY_WORDS.AI_NATIVE_NOT_ENABLED }} />
      </MemoryRouter>,
    );
    const row = screen.getAllByRole("option").find((option) => option.textContent?.includes("AI Native Loop"))!;
    expect(row.getAttribute("data-runtime")).toBe("off");
    expect(row.querySelector("[data-runtime-badge]")?.textContent).toBe("OFF");
    expect(row.getAttribute("title")).toBe(AVAILABILITY_WORDS.AI_NATIVE_NOT_ENABLED);
  });
});

function mountShell(route: string, availability: Response | (() => Response)) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/portal/registry")) return new Response(JSON.stringify(registry), { status: 200, headers: { ETag: `"${registry.content_digest}"` } });
    if (url.includes("/portal/summary")) return json(summary);
    if (url.includes("/portal/links")) return json(linksDocument);
    if (url.includes("/api/v1/quantbt/ai-native/availability")) return typeof availability === "function" ? availability() : availability.clone();
    if (url.includes("/api/v1/quantbt/ai-native")) return json({ error: { code: "AI_NATIVE_NOT_ENABLED", message: "not enabled" } }, 404);
    if (url.includes("/api/v1/research/alphas")) return json({ entries: [] });
    return json({ error: { code: "NOT_UNDER_TEST", message: "not under test" } }, 404);
  }));
  __resetPortalClientCaches();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <PreferencesProvider>
          <PortalShell />
        </PreferencesProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("B4 · the shell and a deep link with AI Native off (F57)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("the rail reads the server's state, and a deep link names the runtime off switch and leads back to QuantBT", async () => {
    mountShell("/research/quantbt/ai-native/next", json(OFF("AI_NATIVE_RUNTIME_OFF")));
    const nav = await screen.findByRole("navigation", { name: "Primary navigation" });
    await waitFor(() => expect(within(nav).getByText("AI Native Loop").closest("a")!.getAttribute("data-runtime")).toBe("off"));
    // Still the current entry (it owns the path), with its reason.
    expect(nav.querySelectorAll(".portal-navitem-active")).toHaveLength(1);
    const reason = await waitFor(() => {
      const node = document.querySelector("[data-off-reason]");
      expect(node).toBeTruthy();
      return node!;
    }, { timeout: 15_000 });
    expect(reason.getAttribute("data-off-reason")).toBe("AI_NATIVE_RUNTIME_OFF");
    expect(reason.textContent).toContain(AVAILABILITY_WORDS.AI_NATIVE_RUNTIME_OFF);
    expect(within(reason as HTMLElement).getByText("Back to QuantBT").getAttribute("href")).toBe("/research/quantbt");
  }, 20_000);

  it("AVAILABLE: no entry is marked off", async () => {
    mountShell("/", json(AVAILABLE));
    const nav = await screen.findByRole("navigation", { name: "Primary navigation" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(nav.querySelector("[data-runtime]")).toBeNull();
  });
});

describe("AP-02 · one current rail entry, Execution V1/V2 unchanged", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it.each([
    ["/research/quantbt/ai-native/verify", "AI_NATIVE_LOOP"],
    ["/research/quantbt/runs", "QUANTBT_RESEARCH"],
    ["/execution", "EXECUTION_COMMAND_CENTER"],
    ["/execution/operations", "EXECUTION_OPERATIONS"],
    ["/governance/approvals", "EXECUTION_APPROVALS"],
    ["/deployments/alphas", "EXECUTION_ALPHA_FLEET"],
    ["/deployments/accounts", "EXECUTION_ACCOUNTS_BINDINGS"],
  ])("%s highlights %s alone", async (route, featureId) => {
    mountShell(route, json(AVAILABLE));
    const nav = await screen.findByRole("navigation", { name: "Primary navigation" });
    const active = nav.querySelectorAll(".portal-navitem-active");
    expect(active).toHaveLength(1);
    expect(active[0]!.textContent).toContain(registry.features.find((feature) => feature.id === featureId)!.label);
    expect(active[0]!.getAttribute("href")).toBe(registry.features.find((feature) => feature.id === featureId)!.canonical_route);
  });
});

describe("B1 / U-R7 · the run's entry on Research screens", () => {
  const origin = (overrides: Partial<AiNativeRunOrigin>): AiNativeRunOrigin => ({ run_id: "rrun_a3g", origin: "AI_NATIVE", experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa",
    command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", session_id: null, session_access: "NOT_OWNER", ...overrides });
  const read = (item: AiNativeRunOrigin | null): RunOriginsView => ({ state: "read", byRun: new Map(item ? [[item.run_id, item]] : []) });
  function draw(origins: RunOriginsView | undefined, availability: AiNativeAvailabilityView = { state: "available" }, route = "/research/quantbt/runs") {
    render(
      <MemoryRouter initialEntries={[route]}>
        <Routes><Route path="*" element={<RunEntryLink runId="rrun_a3g" availability={availability} origins={origins} from="run_library" />} /></Routes>
      </MemoryRouter>,
    );
  }
  const link = () => document.querySelector<HTMLAnchorElement>("[data-ai-native-entry]")!;

  it("the reader's own session: Open in AI Native, on 04 Verify, Back to the Run Library", () => {
    draw(read(origin({ session_id: "ses_aaaaaaaaaaaaaaaaaaaa", session_access: "OWNER" })));
    expect(link().textContent).toBe(RUN_ENTRY_COPY.open);
    const entry = resolveEntry(new URLSearchParams(link().getAttribute("href")!.split("?")[1]));
    expect(entry).toMatchObject({ kind: "open", path: "/research/quantbt/ai-native/verify/ses_aaaaaaaaaaaaaaaaaaaa", returnContext: { origin: "run_library", ref: null } });
  });

  it.each([
    ["another member's session", origin({}), RUN_ENTRY_COPY.notOwner],
    ["an experiment with no session", origin({ session_access: "NO_SESSION" }), RUN_ENTRY_COPY.noSession],
  ])("%s: the origin fact, never its id, and Discuss this run", (_label, item, fact) => {
    draw(read(item));
    expect(document.body.textContent).toContain(fact);
    expect(document.body.textContent).not.toContain("ses_");
    expect(link().textContent).toBe(RUN_ENTRY_COPY.discuss);
    expect(resolveEntry(new URLSearchParams(link().getAttribute("href")!.split("?")[1]))).toMatchObject({ kind: "open", discussRun: "rrun_a3g" });
  });

  it("a run no AI Native command admitted, an origins read that did not answer, a screen that reads none: Discuss this run only", () => {
    for (const origins of [read(null), { state: "not-read", words: "x" } as const, { state: "loading" } as const, undefined]) {
      draw(origins);
      expect(link().getAttribute("data-ai-native-entry")).toBe("discuss");
      expect(document.body.textContent).not.toMatch(/from AI Native/);
      cleanup();
    }
  });

  it("AI Native off: a word with the reason, no link", () => {
    draw(read(origin({ session_id: "ses_aaaaaaaaaaaaaaaaaaaa", session_access: "OWNER" })), unavailable("AI_NATIVE_NOT_ENABLED"));
    expect(link().tagName).toBe("SPAN");
    expect(link().textContent).toBe(RUN_ENTRY_COPY.off);
    expect(link().getAttribute("title")).toBe(AVAILABILITY_WORDS.AI_NATIVE_NOT_ENABLED);
  });

  it("keeps the Research screen's explicit workspace on the link (as every Research link does)", () => {
    draw(read(null), { state: "available" }, "/research/quantbt/runs?workspace_id=ws_a3g");
    expect(new URL(link().getAttribute("href")!, "http://x").searchParams.get("workspace_id")).toBe("ws_a3g");
  });

  it("reads origins once per page, with the run ids and the workspace, and says not-read on a refusal", async () => {
    const fetch = vi.fn(async () => json({ schema_version: "ai_native.run_origins.v1", workspace_id: "ws_a3g", items: [origin({})] }));
    vi.stubGlobal("fetch", fetch);
    const view = await readRunOrigins(["rrun_a3g", "rrun_b", "rrun_a3g"], undefined, "ws_a3g");
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/v1/quantbt/ai-native/run-origins?run_ids=rrun_a3g,rrun_b&workspace_id=ws_a3g", expect.anything());
    expect(view.state === "read" && view.byRun.get("rrun_a3g")?.origin).toBe("AI_NATIVE");
    fetch.mockImplementation(async () => json({ error: { code: "AI_NATIVE_EXPERIMENTS_NOT_ENABLED", message: "x" } }, 404));
    expect((await readRunOrigins(["rrun_a3g"])).state).toBe("not-read");
    expect(await readRunOrigins([])).toEqual({ state: "read", byRun: new Map() });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("F20: a Library of another workspace says AI Native cannot discuss its runs, never a link that would 404", async () => {
    const fetch = vi.fn(async () => json({ error: { code: "AI_NATIVE_SESSION_NOT_FOUND", message: "x" } }, 404));
    vi.stubGlobal("fetch", fetch);
    const view = await readRunOrigins(["rrun_a3g"], undefined, "ws_other");
    expect(view).toEqual({ state: "other-workspace", words: RUN_ORIGINS_OTHER_WORKSPACE });
    /* Without a named workspace a 404 is not that fact; the module-off codes stay not-read. */
    expect((await readRunOrigins(["rrun_a3g"])).state).toBe("not-read");
    fetch.mockImplementation(async () => json({ error: { code: "AI_NATIVE_NOT_ENABLED", message: "x" } }, 404));
    expect((await readRunOrigins(["rrun_a3g"], undefined, "ws_other")).state).toBe("not-read");
    draw(view, { state: "available" }, "/research/quantbt/runs?workspace_id=ws_other");
    const word = document.querySelector('[data-ai-native-entry="other-workspace"]');
    expect(word?.textContent).toBe(RUN_ENTRY_COPY.otherWorkspace);
    expect(word?.getAttribute("title")).toBe(RUN_ORIGINS_OTHER_WORKSPACE);
    expect(document.querySelector('[data-action="discuss-run"]')).toBeNull();
  });
});

describe("C5 · a module that fails says so in its pane", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

  it.each([
    ["JavaScript import", new TypeError("Failed to fetch dynamically imported module: /assets/AiNativeModule.js")],
    ["absolute CSS preload", new Error("Unable to preload CSS for http://127.0.0.1:4418/assets/AiNativeModule.css")],
    ["relative CSS preload", new Error("Unable to preload CSS for /assets/AiNativeModule.css")],
  ])("a chunk that does not load (%s): the reason, Retry reloads, Back; the path change clears it", async (_label, error) => {
    const reload = vi.fn();
    const Broken = lazy(() => Promise.reject(error));
    render(
      <MemoryRouter initialEntries={["/research/quantbt/ai-native"]}>
        <Link to="/">elsewhere</Link>
        <Suspense fallback={<span>loading</span>}>
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<ModuleErrorBoundary label="AI Native Loop" reload={reload}><Broken /></ModuleErrorBoundary>} />
            <Route path="/" element={<ModuleErrorBoundary label="Command Center"><span>home</span></ModuleErrorBoundary>} />
          </Routes>
        </Suspense>
      </MemoryRouter>,
    );
    const panel = await screen.findByRole("alert");
    expect(panel.getAttribute("data-module-error")).toBe("chunk");
    expect(panel.textContent).toContain("AI Native Loop · module not loaded");
    expect(panel.textContent).toContain(MODULE_ERROR_COPY.chunk);
    within(panel).getByText("Retry").click();
    expect(reload).toHaveBeenCalledOnce();
    expect(within(panel).getByText("Back")).toBeTruthy();
    act(() => screen.getByText("elsewhere").click());
    expect(await screen.findByText("home")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a render error: its own words, and Retry draws the screen again", async () => {
    const reload = vi.fn();
    let fail = true;
    function Flaky() {
      if (fail) throw new Error("boom");
      return <span>drawn</span>;
    }
    render(
      <MemoryRouter>
        <ModuleErrorBoundary label="QuantBT Backtest" reload={reload}><Flaky /></ModuleErrorBoundary>
      </MemoryRouter>,
    );
    const panel = screen.getByRole("alert");
    expect(panel.getAttribute("data-module-error")).toBe("render");
    expect(panel.textContent).toContain(MODULE_ERROR_COPY.render);
    fail = false;
    act(() => within(panel).getByText("Retry").click());
    expect(screen.getByText("drawn")).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(isChunkLoadError(new Error("boom"))).toBe(false);
    expect(isChunkLoadError(new TypeError("error loading dynamically imported module"))).toBe(true);
  });

  it.each([
    [new TypeError("Importing a module script failed"), true],
    [new Error("ChunkLoadError: Loading chunk AI failed"), true],
    [new Error("Loading chunk 42 failed"), true],
    ["Unable to preload CSS for /assets/AiNativeModule.css", true],
    [new Error("Unable to preload CSS for"), false],
    [new Error("CSS render failed"), false],
    [new Error("Unable to preload image for /assets/image.png"), false],
    [null, false],
  ])("classifies the module-asset failure without changing ordinary errors: %s", (error, chunk) => {
    expect(isChunkLoadError(error)).toBe(chunk);
  });
});

describe("Portal Map · data_mode NONE is no summary source, not a missing contract", () => {
  it("does not say 'no data contract'", () => {
    expect(dataModeBanner("NONE")).not.toMatch(/no data contract/i);
    expect(dataModeBanner("NONE")).toMatch(/no Portal summary/i);
  });
});
