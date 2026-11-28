/**
 * A3-F · `Send to full verification` beyond the p17 probe and its return path (A3 §7.1–7.2, §7.6; DX-339).
 * UI_FIXTURE lane: fetch is stubbed with canonical fixtures and typed variants; nothing here is a real-lane receipt
 * (the real spec `a3f-full-verification-return.real-spec.ts` names what the closing must prove on the cell).
 *
 *  - 05 resolves what the release admits for the run's own binding (requested spec → setup options) and says it;
 *    walk-forward is never called independent OOS.
 *  - The button opens New Run bound to the version, with the run's declaration (`?from=`) on Optimization, and the
 *    05 focus as the return context in history state; nothing is posted.
 *  - A run screen reached from an AI Native focus hands its run back on `Back to <focus>`; a Research origin does not.
 *  - Back on 05 the run is offered, never pinned: `Pin` is one `context.update` (pin it, unpin the previous run).
 *  - New Run keeps the return context through its step entries and draws the way back.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RegistryListResponse } from "../../../research/alphaImportClient";
import type { AtlasDocument } from "../../../research/atlas";
import { NewRunRoute } from "../../../research/NewRunRoute";
import type { SetupOptions } from "../../../research/setupClient";
import { AiNativeModule } from "../AiNativeModule";
import { fullVerificationHref, resolveNavigationTarget } from "../routes";
import { AiNativeReturnLink } from "../shell/ReturnLink";
import { fullVerificationNote, fullVerificationOffer } from "../state/fullVerification";
import { returnedRunOf, returnLinkWithRun } from "../state/returnContext";
import { json, listPage, readFixture, requestedSpec, RUN_A, session, SID, type ReadFixture } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const ROOT = join(__dirname, "..", "..", "..", "..", "..", "..", "..");
const contract = <T,>(name: string): T => JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures", name), "utf8")) as T;
const FIXED = contract<SetupOptions>("research-run-setup-options.fixed.valid.json");
const FIXED_PROFILE = FIXED.profiles[0]!;
/** The cell's built-in answer (A3-F inventory 2026-11-03): two advanced profiles enabled beside the fixed one. */
const WITH_SEARCH: SetupOptions = {
  ...FIXED,
  profiles: [
    FIXED_PROFILE,
    { ...FIXED_PROFILE, profile_id: "p10.delta-signal-notional-wfo.v2", protocol: "advanced", trial_count: { min: 3, max: 3 }, trial_default: 3 },
    { ...FIXED_PROFILE, profile_id: "p10.delta-signal-notional-causal-inner.v1", protocol: "advanced", optimization_schedule: "per_fold_causal", trial_count: { min: 3, max: 3 }, trial_default: 3, trial_scope: "PER_OUTER_FOLD_STUDY", max_total_trials: 48 },
    { ...FIXED_PROFILE, profile_id: "p10.vn-stock-daily-observed-fixed.v1", state: "DISABLED", reason_code: "PROFILE_DATASET_NOT_ADMITTED" },
  ],
};
const RETURNED = "rrun_ffff0000ffff0000ffff0000ffff0000";
const READ = `/research/quantbt/ai-native/read-results/${SID}`;
const available = { state: "AVAILABLE", reason_code: null };

type Call = { url: string; method: string; body: string | null };
let calls: Call[] = [];

function withHubBinding(fixture: ReadFixture, alpha: string, version: string): ReadFixture {
  const body = fixture.hub.body as { core: Record<string, unknown> };
  const spec = requestedSpec();
  return {
    ...fixture,
    hub: { ...fixture.hub, body: { ...body, core: { ...body.core, run_identity: { binding: { alpha_id: alpha, alpha_name: alpha, alpha_version_id: version, availability: available } } } } },
    requestedSpec: { status: 200, body: { ...spec, requested_spec: { ...spec.requested_spec, data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" } } } },
  };
}

function serve(fixture: ReadFixture, setup: SetupOptions | null) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: typeof init?.body === "string" ? init.body : null });
    if (url.startsWith("/api/v1/research/runs/setup-options")) return setup ? json(200, setup) : json(503, { error: { code: "RESEARCH_SETUP_UNAVAILABLE", message: "x" }, request_id: "r" });
    if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
    if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
    if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(fixture.requestedSpec.status, fixture.requestedSpec.body);
    if (url.startsWith("/api/v1/quantbt/runs")) return json(200, { items: [], page: { has_more: false } });
    if (url.includes("/context") && method === "PATCH") return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 9, manifest: fixture.snapshot.context.manifest, pinned_refs: [] });
    if (url.includes("/exposures")) return json(200, fixture.exposures);
    if (url.includes("/profiles/")) return json(200, fixture.profile);
    if (url.includes("/snapshot")) return json(200, fixture.snapshot);
    if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: fixture.activity, next_after_seq: null, has_more: false, event_cursor: 2, as_of_utc_ms: 1 });
    return json(200, listPage([session()]));
  }));
}

function Landing({ name }: { name: string }) {
  const location = useLocation();
  return (
    <div>
      <div data-testid="landing">{name}</div>
      <div data-testid="landing-search">{location.search}</div>
      <div data-testid="landing-state">{JSON.stringify(location.state ?? null)}</div>
    </div>
  );
}

function renderRead(entry: string | { pathname: string; state: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/new" element={<Landing name="new-run" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openRead(fixture: ReadFixture, setup: SetupOptions | null, entry: string | { pathname: string; state: unknown } = READ) {
  serve(fixture, setup);
  renderRead(entry);
  await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
  await waitFor(() => expect(document.querySelector('[data-result-row="sharpe"] .v')?.textContent).toContain("PRESENT"));
}

function openActions() {
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  return document.querySelector("[data-actions-popover]") as HTMLElement;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("A3-F · the New Run link of full verification", () => {
  it("names the version and, from a run, that run's declaration on Optimization; ids are percent-encoded, never parsed", () => {
    expect(fullVerificationHref({ alpha_id: "a b", alpha_version_id: "av_1&x" })).toBe("/research/quantbt/runs/new?alpha=a+b&av=av_1%26x");
    expect(fullVerificationHref({ alpha_id: "a", alpha_version_id: "av_1", from_run_id: "rrun_1&step=review" }))
      .toBe("/research/quantbt/runs/new?alpha=a&av=av_1&from=rrun_1%26step%3Dreview&step=optimization");
    expect(resolveNavigationTarget("new_run", null, { alpha_id: "a", alpha_version_id: "av_1", from_run_id: RUN_A })).toContain(`from=${RUN_A}`);
    expect(resolveNavigationTarget("new_run", null, null)).toBe("/research/quantbt/runs/new");
  });
});

describe("A3-F · what this release admits for the binding (A3 §7.2)", () => {
  it("search profiles are the ENABLED advanced ones, per-fold scope said; DISABLED pairs keep their code; never 'OOS'", () => {
    const offer = fullVerificationOffer(WITH_SEARCH);
    expect(offer.searches.map((row) => row.profile_id)).toEqual(["p10.delta-signal-notional-wfo.v2", "p10.delta-signal-notional-causal-inner.v1"]);
    expect(offer.fixed.map((row) => row.profile_id)).toEqual(["p04.fixed-qualification.v1"]);
    const note = fullVerificationNote(offer)!;
    expect(note).toContain("crypto-binance-1m · BTCUSDT · 1h");
    expect(note).toContain("p10.delta-signal-notional-causal-inner.v1 (mode_1_decay · per_fold_causal · 3 trials per outer fold)");
    expect(note).toContain("mode_4_is_only_robust · per_fold_causal PROFILE_NOT_OPENED");
    expect(note).not.toContain("p10.vn-stock-daily-observed-fixed.v1");
    expect(note).toContain("walk-forward is not independent OOS unless the run's own claim says so");
  });

  it("a version with only the fixed profile is told so, with the fixed profile named", () => {
    const note = fullVerificationNote(fullVerificationOffer(FIXED))!;
    expect(note).toContain("no search profile admitted for this version · fixed only: p04.fixed-qualification.v1");
  });
});

describe("A3-F · 05 Send to full verification", () => {
  it("opens New Run with the version, the run read and Optimization, the 05 focus as return context; nothing is posted", async () => {
    await openRead(withHubBinding(readFixture("available"), "delta-rsi-polynomial-alpha", "av_delta_rsi_polynomial_alpha_1_0_0"), WITH_SEARCH);
    const pop = openActions();
    await waitFor(() => expect(pop.querySelector("[data-full-verification-offer]")?.textContent).toContain("p10.delta-signal-notional-wfo.v2"));
    const button = within(pop).getByRole("button", { name: "Send to full verification" }) as HTMLButtonElement;
    expect(button.title).toContain(`a copy of ${RUN_A}'s declaration`);
    fireEvent.click(button);
    expect((await screen.findByTestId("landing")).textContent).toBe("new-run");
    /* A3 W2D: with admitted searches the link names the first one the server listed and opens on Walk-forward (intended change). */
    expect(screen.getByTestId("landing-search").textContent).toBe(`?alpha=delta-rsi-polynomial-alpha&av=av_delta_rsi_polynomial_alpha_1_0_0&from=${RUN_A}&protocol=advanced&mode=mode_1_decay&schedule=global&profile=p10.delta-signal-notional-wfo.v2&step=windows`);
    expect(JSON.parse(screen.getByTestId("landing-state").textContent!)).toMatchObject({ return_context: { origin: "ai_native_read", ref: SID } });
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
    expect(calls.some((call) => call.url.startsWith("/api/v1/research/runs/setup-options?") && call.url.includes("dataset_id=crypto-binance-1m"))).toBe(true);
  });

  it("an unread setup answer is said in words and the button still opens the native setup (New Run is the authority)", async () => {
    await openRead(withHubBinding(readFixture("available"), "alpha-demo", "av_demo_1"), null);
    const pop = openActions();
    await waitFor(() => expect(pop.querySelector("[data-full-verification-offer]")?.textContent).toContain("admitted profiles not read"));
    expect((within(pop).getByRole("button", { name: "Send to full verification" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("A3-F · the return path (A3 §7.6)", () => {
  it("a run screen hands its run back only to an AI Native focus, and only an opaque id", () => {
    expect(returnLinkWithRun({ origin: "ai_native_read", ref: SID }, RETURNED)).toMatchObject({ path: READ, state: { returned_run_ref: RETURNED } });
    expect(returnLinkWithRun({ origin: "evidence_hub", ref: RUN_A }, RETURNED)).toBeNull();
    expect(returnLinkWithRun({ origin: "ai_native_read", ref: SID }, "bad\u0000id")).toBeNull();
    expect(returnedRunOf({ returned_run_ref: RETURNED })).toBe(RETURNED);
    expect(returnedRunOf({ returned_run_ref: "x".repeat(300) })).toBeNull();
    expect(returnedRunOf({ returned_run_ref: 7 })).toBeNull();
  });

  it("`Back to 05 Read · with <run>` from Run Progress carries the run in history state, nothing else", () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: `/research/quantbt/runs/${RETURNED}/progress`, state: { return_context: { origin: "ai_native_read", ref: SID } } }]}>
        <Routes>
          <Route path="/research/quantbt/runs/:runId/progress" element={<AiNativeReturnLink runId={RETURNED} />} />
          <Route path="/research/quantbt/ai-native/read-results/:sid" element={<Landing name="05" />} />
        </Routes>
      </MemoryRouter>,
    );
    const link = screen.getByRole("link", { name: `← Back to 05 Read · with ${RETURNED}` });
    fireEvent.click(link);
    expect(screen.getByTestId("landing").textContent).toBe("05");
    expect(JSON.parse(screen.getByTestId("landing-state").textContent!)).toEqual({ returned_run_ref: RETURNED });
  });

  it("back on 05 the run is offered, not pinned; Pin is one context.update that pins it and unpins the run read before", async () => {
    await openRead(withHubBinding(readFixture("available"), "alpha-demo", "av_demo_1"), FIXED, { pathname: READ, state: { returned_run_ref: RETURNED } });
    const notice = await waitFor(() => {
      const found = document.querySelector("[data-returned-run]");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(notice.textContent).toContain(`back from Research with run ${RETURNED} · not pinned in this session yet`);
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(0);
    await act(async () => { fireEvent.click(within(notice).getByRole("button", { name: `Pin ${RETURNED}` })); });
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
    const patch = JSON.parse(calls.find((call) => call.method === "PATCH")!.body!);
    expect(patch.pin).toEqual([{ ref_kind: "RUN", ref: RETURNED }]);
    expect(patch.unpin).toEqual([{ ref_kind: "RUN", ref: RUN_A }]);
  });
});

describe("A3-F · New Run keeps the way back", () => {
  const registry = contract<RegistryListResponse>("research-alpha-import.registry.valid.json");
  const atlas = contract<{ atlas: AtlasDocument }>("research-foundation.atlas-current.valid.json");
  const catalog = contract<unknown>("research-preflight.dataset-catalog.valid.json");

  it("draws `Back to 05 Read` from the return context and keeps it when the step changes", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/v1/research/quantbt/atlas") return new Response(JSON.stringify(atlas), { status: 200, headers: { "content-type": "application/json" } });
      if (url.pathname === "/api/v1/research/alphas") return new Response(JSON.stringify(registry), { status: 200, headers: { "content-type": "application/json" } });
      if (url.pathname === "/api/v1/research/datasets") return new Response(JSON.stringify(catalog), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ error: { code: "RESEARCH_NOT_FOUND", message: "nf" }, request_id: "r" }), { status: 404, headers: { "content-type": "application/json" } });
    }));
    render(
      <MemoryRouter initialEntries={[{ pathname: "/research/quantbt/runs/new", search: "?alpha=alpha-demo", state: { return_context: { origin: "ai_native_read", ref: SID } } }]}>
        <NewRunRoute />
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.querySelector("[data-screen=new-run]")).not.toBeNull());
    expect(screen.getByRole("link", { name: "← Back to 05 Read" }).getAttribute("href")).toBe(READ);
    const pill = document.querySelector('[data-step-pill="strategy"]') as HTMLElement;
    fireEvent.click(pill);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(screen.getByRole("link", { name: "← Back to 05 Read" }).getAttribute("href")).toBe(READ);
  });
});
