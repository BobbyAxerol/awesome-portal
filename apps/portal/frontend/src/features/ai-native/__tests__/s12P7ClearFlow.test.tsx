/**
 * S12-P7 (DX-335) · clear-flow walk-through defects (A2 §11.4): a UX gap
 * that makes the reader run or edit the wrong thing is a correctness defect.
 *
 * UI_FIXTURE lane (fetch stubs, jsdom). One block per walk-through item:
 *  #1  02 data context resolve refusal names the chosen source, code, words and request id;
 *  #3  the formula placeholder is valid for the inputs the form declares, and the form lists them;
 *  #7  unsaved source edits survive a step change (tab buffer) and 03/04/06 say they are not checked;
 *  #10/#16 pickers tell rows apart with data the FE already receives (ids secondary);
 *  #12 a compiled plan with refusals reads refused, never "missing inputs" or "awaiting approval";
 *  #18 01 of an existing session reads loading while its snapshot and history load;
 *  #19 01 data state agrees with itself (header, source bar, Layers) from one pinned-MARKET state;
 *  #28 05 window chip / band shows three_window_decay windows as published.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule, clearAiNativeStorage } from "../AiNativeModule";
import type { AiNativeEvent, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { ChooseRunCard } from "../screens/ChooseRunCard";
import { FormulaAnalyzeForm } from "../screens/FormulaAnalyze";
import { SourceEditor } from "../screens/SourceEditor";
import { ctaModel, headerChip, nextLine, resultsStatus, verifyView } from "../state/verify";
// Pure parts added with the fixes (the DOM blocks above them are the failing-first evidence).
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { PortalApiError } from "../../../lib/api";
import { resolveRefusalText } from "../screens/MarketResolver";
import { runPickHead } from "../screens/ChooseRunCard";
import { UnsavedBufferNotice } from "../screens/UnsavedBufferNotice";
import { draftPickHead, draftPickIds } from "../state/drafts";
import { readSourceBuffer, sourceBufferKey, UNSAVED_NOT_CHECKED, writeSourceBuffer } from "../state/sourceBuffer";
import { fixedWindowsOf } from "../state/useRunEvidence";
import { planRefused, refusedReason } from "../state/verify";
import { FORMULA_FUNCTIONS, formulaHelp, marketPinView } from "../state/writeIndicator";
import { loadControlApiContract } from "./controlApiContracts";
import {
  ANCHOR,
  draftDoc,
  revisionHeader,
  DFT,
  DR,
  HOUR,
  json,
  listPage,
  marketBinding,
  MKT,
  readFixture,
  RUN_A,
  s5IncompletePlan,
  S4_SOURCE_BASE,
  sha,
  session,
  SID,
  snapshot,
  writeFixture,
} from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const CATALOG = { schema_version: "research.dataset-catalog.v1", coverage_rule: "month partitions", datasets: [] };

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
type Override = (url: string, method: string, body: unknown) => Response | Promise<Response> | undefined;

function activityPage(items: AiNativeEvent[] = []) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

/** One fetch stub: the override first, then the plain session list (every test names what it needs). */
function stub(extra: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const answer = extra(url, method, body);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      return json(200, listPage([session()]));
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

/** A promise that never settles: a read still in flight on a slow network. */
function never(): Promise<Response> {
  return new Promise<Response>(() => undefined);
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ #1 */

describe("#1 · 02 data context resolve refusal (DX-335)", () => {
  it("shows the server's typed refusal for the source actually chosen: code verbatim, its words, request id; the VENUE-or-FIXTURE line only for a dataset", async () => {
    stub((url, method, body) => {
      if (method !== "POST" || url !== `${API}/market-context/resolve`) return undefined;
      const kind = (body as { source_kind?: string }).source_kind;
      return kind === "VENUE"
        ? json(422, { error: { code: "MARKET_CANDLES_FEATURE_DISABLED", message: "Venue candles are disabled in this deployment" }, request_id: "req-venue-1" })
        : json(422, { error: { code: "MARKET_BINDING_NOT_RESOLVABLE", message: "Fixture bars are not enabled in this deployment" }, request_id: "req-fixture-1" });
    });
    renderAt("/research/quantbt/ai-native/write");
    const resolver = await screen.findByRole("form", { name: "Data context" });
    fireEvent.click(within(resolver).getByRole("button", { name: "Resolve" }));
    const fixtureAlert = await waitFor(() => {
      const element = resolver.querySelector("[data-resolver-refusal]");
      if (!element) throw new Error("no refusal");
      return element as HTMLElement;
    });
    expect(fixtureAlert.getAttribute("role")).toBe("alert");
    expect(fixtureAlert.textContent).toContain("fixture");
    expect(fixtureAlert.textContent).toContain("MARKET_BINDING_NOT_RESOLVABLE");
    expect(fixtureAlert.textContent).toContain("Fixture bars are not enabled in this deployment");
    expect(fixtureAlert.textContent).toContain("request_id req-fixture-1");
    expect(fixtureAlert.textContent).not.toContain("choose a VENUE or FIXTURE context");

    fireEvent.change(within(resolver).getByRole("combobox", { name: "source" }), { target: { value: "VENUE:BINANCE" } });
    fireEvent.click(within(resolver).getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(resolver.querySelector("[data-resolver-refusal]")?.getAttribute("data-resolver-refusal")).toBe("MARKET_CANDLES_FEATURE_DISABLED"));
    const venueAlert = resolver.querySelector("[data-resolver-refusal]") as HTMLElement;
    expect(venueAlert.textContent).toContain("venue · BINANCE");
    expect(venueAlert.textContent).toContain("MARKET_CANDLES_FEATURE_DISABLED");
    expect(venueAlert.textContent).toContain("Venue candles are disabled in this deployment");
    expect(venueAlert.textContent).toContain("request_id req-venue-1");
    expect(venueAlert.textContent).not.toContain("choose a VENUE or FIXTURE context");
    expect(venueAlert.textContent).not.toContain("Fixture bars");
  });
});

/* ------------------------------------------------------------------ #3 */

/** The formula.v1 function list as the published contract states it (job.schema.json `FORMULA` parameters). */
function contractFunctions(): string[] {
  const root = join(__dirname, "../../../../../../../packages/contracts/ai-native/analysis/job.schema.json");
  const text = readFileSync(root, "utf8");
  const match = /calls of ([a-z_ ]+) only\./.exec(text);
  if (!match) throw new Error("formula.v1 function list not found in job.schema.json");
  return match[1].trim().split(/\s+/);
}

/** Every bare name of an expression that is not a call of an allowed function (what the server would refuse with no declared input). */
function undeclaredNames(expression: string, functions: readonly string[]): string[] {
  const names: string[] = [];
  const pattern = /[A-Za-z_][A-Za-z0-9_]*/g;
  for (let match = pattern.exec(expression); match !== null; match = pattern.exec(expression)) {
    const call = expression.slice(match.index + match[0].length).trimStart().startsWith("(");
    if (!(call && functions.includes(match[0]))) names.push(match[0]);
  }
  return names;
}

describe("#3 · formula placeholder and declared inputs (DX-335)", () => {
  it("01 formula form: the placeholder uses numbers and allowed functions only, and the form lists the declared inputs (none) and the contract's function list", () => {
    const functions = contractFunctions();
    render(
      <MemoryRouter>
        <FormulaAnalyzeForm sessionId={SID} draft="" onClose={() => undefined} />
      </MemoryRouter>,
    );
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    const input = within(form).getByRole("textbox", { name: /formula/ }) as HTMLInputElement;
    expect(input.placeholder.length).toBeGreaterThan(0);
    expect(undeclaredNames(input.placeholder, functions)).toEqual([]);
    const help = form.querySelector("[data-formula-help]") as HTMLElement;
    expect(help).not.toBeNull();
    expect(help.textContent).toContain("declared inputs · none");
    for (const name of functions) expect(help.textContent).toContain(name);
  });

  it("02 Analyze this · FORMULA on a pinned binding: the placeholder names bar columns, and the form lists them and the functions", async () => {
    const fixture = writeFixture("study");
    stub((url, method) => {
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, fixture.bars, { ETag: fixture.bars.etag });
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, fixture.binding);
      if (url.startsWith(`${API}/analyses?`)) return json(200, { schema_version: "ai_native.analysis_list.v1", session_id: SID, items: [], next_cursor: null, as_of_utc_ms: 1, etag: "\"l\"" });
      if (url.includes("/exposures")) return json(200, fixture.exposures);
      if (url.includes("/snapshot")) return json(200, fixture.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(fixture.activity));
      void method;
      return undefined;
    });
    renderAt(`/research/quantbt/ai-native/write/${SID}`);
    await waitFor(() => expect(document.querySelector("[data-market-pane]")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Actions list" })).getByRole("button", { name: "Analyze this" }));
    const form = screen.getByRole("form", { name: "Analyze this" });
    fireEvent.change(within(form).getByRole("combobox", { name: "kind" }), { target: { value: "FORMULA" } });
    const help = form.querySelector("[data-formula-help]") as HTMLElement;
    expect(help).not.toBeNull();
    for (const column of ["open", "high", "low", "close", "volume"]) expect(help.textContent).toContain(column);
    for (const name of contractFunctions()) expect(help.textContent).toContain(name);
    const input = within(form).getByRole("textbox", { name: "formula" }) as HTMLInputElement;
    expect(undeclaredNames(input.placeholder, contractFunctions()).every((name) => ["open", "high", "low", "close", "volume"].includes(name))).toBe(true);
  });
});

/* ------------------------------------------------------------------ #7 */

const HEAD = { revision_id: DR(2), source_text: S4_SOURCE_BASE, source_digest: sha(S4_SOURCE_BASE) };
const BUFFER_KEY = `ai-native:source-buffer:usr_a:${DFT}`;

describe("#7 · unsaved source edits are kept per draft for this tab (DX-335)", () => {
  it("a dirty buffer survives the editor unmounting (step change) and comes back as `unsaved · local buffer`", () => {
    const onSave = vi.fn();
    const first = render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    const edited = `${S4_SOURCE_BASE}# my edit\n`;
    fireEvent.change(screen.getByRole("textbox", { name: "Source" }), { target: { value: edited } });
    expect(window.sessionStorage.getItem(BUFFER_KEY)).not.toBeNull();
    first.unmount();
    render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    expect((screen.getByRole("textbox", { name: "Source" }) as HTMLTextAreaElement).value).toBe(edited);
    expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("UNSAVED");
    expect(document.querySelector("[data-buffer-state]")?.textContent).toBe("unsaved · local buffer");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("a buffer equal to the revision is not kept; logout / another actor clears the tab copy", () => {
    render(<SourceEditor revision={HEAD} mode="EDIT" onSave={vi.fn()} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    const box = screen.getByRole("textbox", { name: "Source" });
    fireEvent.change(box, { target: { value: `${S4_SOURCE_BASE}x` } });
    expect(window.sessionStorage.getItem(BUFFER_KEY)).not.toBeNull();
    fireEvent.change(box, { target: { value: S4_SOURCE_BASE } });
    expect(window.sessionStorage.getItem(BUFFER_KEY)).toBeNull();
    fireEvent.change(box, { target: { value: `${S4_SOURCE_BASE}y` } });
    clearAiNativeStorage("usr_b");
    expect(window.sessionStorage.getItem(BUFFER_KEY)).not.toBeNull();
    clearAiNativeStorage("usr_a");
    expect(window.sessionStorage.getItem(BUFFER_KEY)).toBeNull();
  });

  it("a saved buffer is dropped from the tab once the read model returns the saved head", async () => {
    const saved = { revision_id: DR(3), source_text: `${S4_SOURCE_BASE}z`, source_digest: sha(`${S4_SOURCE_BASE}z`) };
    const onSave = vi.fn(async () => ({ kind: "SAVED" as const, revisionId: DR(3) }));
    const view = render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Source" }), { target: { value: saved.source_text } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    view.rerender(<SourceEditor revision={saved} mode="EDIT" onSave={onSave} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    await waitFor(() => expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("SAVED"));
    expect(window.sessionStorage.getItem(BUFFER_KEY)).toBeNull();
  });

  // Found by the real lane (QE-J03 on b5db8325): the screen remounts the editor while a save is in flight.
  it("a save that succeeds while the editor remounts leaves no stale buffer: the new editor reads SAVED, never a CAS warning", async () => {
    const saved = { revision_id: DR(3), source_text: `${S4_SOURCE_BASE}w`, source_digest: sha(`${S4_SOURCE_BASE}w`) };
    let resolve: (value: { kind: "SAVED"; revisionId: string }) => void = () => undefined;
    const onSave = vi.fn(() => new Promise<{ kind: "SAVED"; revisionId: string }>((r) => (resolve = r)));
    const first = render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Source" }), { target: { value: saved.source_text } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    first.unmount();
    await act(async () => resolve({ kind: "SAVED", revisionId: DR(3) }));
    expect(window.sessionStorage.getItem(BUFFER_KEY)).toBeNull();
    render(<SourceEditor revision={saved} mode="EDIT" onSave={onSave} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("SAVED");
    expect(document.body.textContent).not.toContain("Save will be refused");
  });

  it("a kept buffer whose text is the head's bytes is not restored as unsaved (it is saved)", () => {
    const saved = { revision_id: DR(4), source_text: `${S4_SOURCE_BASE}v`, source_digest: sha(`${S4_SOURCE_BASE}v`) };
    writeSourceBuffer("usr_a", DFT, HEAD, saved.source_text);
    expect(window.sessionStorage.getItem(BUFFER_KEY)).not.toBeNull();
    render(<SourceEditor revision={saved} mode="EDIT" onSave={vi.fn()} bufferKey={{ actor: "usr_a", draftId: DFT }} />);
    expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("SAVED");
    expect(window.sessionStorage.getItem(BUFFER_KEY)).toBeNull();
  });
});

/* ------------------------------------------------------------- #10/#16 */

const RUN_PAGE = {
  schema_version: "research.run-library.v1",
  read_authority: "PORTAL_PERSISTED_RESEARCH",
  items: [
    {
      run_id: RUN_A,
      display_label: null,
      status: "COMPLETED",
      status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } },
      created_at_utc_ms: 1760000000000,
      binding: { alpha_id: "sma-regime-example", alpha_name: "SMA regime", alpha_version_id: "av_sma-regime-example_1.1.0", av: "1.1.0", digest: `sha256:${"a".repeat(64)}` },
      binding_availability: { state: "AVAILABLE", reason_code: null },
      instrument: { display: "BTCUSDT 1h", availability: { state: "AVAILABLE", reason_code: null } },
      mode: { display: null, key: null, schedule: null, protocol: "three_window_decay", availability: { state: "AVAILABLE", reason_code: null } },
    },
  ],
  page: { limit: 50, total_rows: 1, filtered_rows: 1, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
};

describe("#10/#16 · Choose run rows can be told apart (DX-335)", () => {
  it("a run row leads with the alpha, version, instrument, created time and status; the run id stays visible, mono, secondary", async () => {
    stub((url) => (url.startsWith("/api/v1/quantbt/runs") ? json(200, RUN_PAGE) : undefined));
    render(
      <MemoryRouter>
        <ChooseRunCard workspaceId="ws1" pinnedRunId={null} pinBlockedReason={null} pending={false} onPin={() => undefined} />
      </MemoryRouter>,
    );
    const row = await waitFor(() => {
      const element = document.querySelector(`[data-run-row='${RUN_A}']`);
      if (!element) throw new Error("no run row");
      return element as HTMLElement;
    });
    const head = row.querySelector("[data-run-head]") as HTMLElement;
    expect(head).not.toBeNull();
    expect(head.textContent).toContain("SMA regime");
    expect(head.textContent).toContain("1.1.0");
    expect(head.textContent).toContain("BTCUSDT 1h");
    expect(head.textContent).not.toContain(RUN_A);
    const id = row.querySelector("[data-run-id]") as HTMLElement;
    expect(id.textContent).toBe(RUN_A);
    expect(id.className).toContain("mono");
    expect(row.textContent).toContain("2025-10-09T08:53:20.000Z");
    expect(row.textContent).toContain("COMPLETED");
  });

  it("a run row without a published binding or instrument says so in words, never blank", async () => {
    const bare = { ...RUN_PAGE, items: [{ ...RUN_PAGE.items[0], binding: null, binding_availability: { state: "UNAVAILABLE", reason_code: "X" }, instrument: { display: null, availability: { state: "UNAVAILABLE", reason_code: "X" } } }] };
    stub((url) => (url.startsWith("/api/v1/quantbt/runs") ? json(200, bare) : undefined));
    render(
      <MemoryRouter>
        <ChooseRunCard workspaceId="ws1" pinnedRunId={null} pinBlockedReason={null} pending={false} onPin={() => undefined} />
      </MemoryRouter>,
    );
    const head = await waitFor(() => {
      const element = document.querySelector(`[data-run-row='${RUN_A}'] [data-run-head]`);
      if (!element) throw new Error("no run head");
      return element as HTMLElement;
    });
    expect(head.textContent).toContain("alpha not published");
    expect(head.textContent).toContain("instrument not published");
  });
});

/* ----------------------------------------------------------------- #12 */

describe("#12 · a compiled plan with refusals reads refused (DX-335)", () => {
  const plan: AiNativePlanRevision = s5IncompletePlan();
  const refused = "refused · RESEARCH_RUN_CREATE_FORBIDDEN · your role cannot create research runs here · nothing will run";

  it("header, CTA reason, Next line and results say refused with the code verbatim, never missing inputs or approval", () => {
    expect(plan.refusals.map((row) => row.reason_code)).toContain("RESEARCH_RUN_CREATE_FORBIDDEN");
    const view = verifyView({ plan, approval: null, command: null });
    const cta = ctaModel({ view, plan, approveBlocked: null, compileBlocked: null, approving: false, compiling: false });
    expect(cta.enabled).toBe(false);
    expect(cta.reason).toBe(refused);
    expect(headerChip(view).label).toBe("plan refused");
    expect(headerChip(view).tone).toBe("red");
    const next = nextLine(view, plan);
    expect(next).toContain("RESEARCH_RUN_CREATE_FORBIDDEN");
    expect(next).toContain("nothing will run");
    expect(next).not.toMatch(/missing inputs|approve/);
    expect(resultsStatus(view)).not.toMatch(/approve/);
  });

  it("a plan with missing inputs only keeps PLAN_INCOMPLETE", () => {
    const missingOnly = { ...plan, refusals: [] };
    const view = verifyView({ plan: missingOnly, approval: null, command: null });
    expect(view).toBe("incomplete");
    expect(headerChip(view).label).toBe("plan incomplete");
  });
});

/* ----------------------------------------------------------------- #18 */

describe("#18 · 01 of an existing session reads loading, not empty (DX-335)", () => {
  it("while the snapshot and history load: no `waiting for input`, no `chat ready`, no `new alpha`, no welcome; a typed loading line", async () => {
    stub((url) => (url.includes("/snapshot") || url.includes("/activity") ? never() : undefined));
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await waitFor(() => expect(document.querySelector("[data-activity-chip]")).not.toBeNull());
    const chip = document.querySelector("[data-activity-chip]") as HTMLElement;
    expect(chip.textContent).toContain("loading");
    expect(chip.textContent).not.toBe("waiting for input");
    expect(document.querySelector("[data-selected-work]")?.textContent).not.toContain("chat ready");
    expect(document.querySelector("[data-selected-work]")?.textContent).toContain("loading");
    expect(document.querySelector(".an-identity-head")?.textContent).not.toContain("new alpha");
    expect(document.querySelector(".an-identity-head")?.textContent).toContain("loading");
    expect(document.body.textContent).not.toContain("Ask anything: no alpha, data or run is needed to start.");
    expect(document.querySelector("[data-history-loading]")).not.toBeNull();
  });

  it("a new session (no id) keeps the empty welcome", async () => {
    stub(() => undefined);
    renderAt("/research/quantbt/ai-native/start");
    await waitFor(() => expect(document.querySelector("[data-activity-chip]")).not.toBeNull());
    expect(document.querySelector("[data-history-loading]")).toBeNull();
  });
});

/* ----------------------------------------------------------------- #19 */

function marketSnapshot(): SessionSnapshot {
  const base = snapshot();
  return {
    ...base,
    context: {
      ...base.context,
      manifest: { ...base.context.manifest, data: { state: "BOUND", ref: MKT, digest: null, summary: "MARKET pinned, not resolved yet" } },
      pinned_refs: [{ ref_kind: "MARKET", ref: MKT }],
    },
  };
}

function dataTexts(): { header: string; source: string; layer: string } {
  return {
    header: document.querySelector("[data-selected-work]")?.textContent ?? "",
    source: document.querySelector(".an-identity-rest")?.textContent ?? "",
    layer: document.querySelector("[data-market-layer]")?.textContent ?? "",
  };
}

describe("#19 · 01 data state agrees with itself (DX-335)", () => {
  it("a pinned MARKET not resolved yet reads the same in the header, the source bar and Layers", async () => {
    stub((url) => {
      if (url.includes("/snapshot")) return json(200, marketSnapshot());
      if (url.includes("/activity")) return json(200, activityPage());
      if (url.startsWith(`${API}/market-context/${MKT}`)) return never();
      return undefined;
    });
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await waitFor(() => expect(document.querySelector("[data-market-layer]")?.textContent ?? "").toContain(MKT));
    const texts = dataTexts();
    for (const text of [texts.header, texts.source, texts.layer]) {
      expect(text).toContain(`MARKET ${MKT}`);
      expect(text).toContain("not resolved");
    }
    expect(texts.source).not.toContain("data not selected");
    expect(texts.layer).not.toMatch(/^none/);
  });

  it("once the binding read answers, all three say the resolved binding", async () => {
    stub((url) => {
      if (url.includes("/snapshot")) return json(200, marketSnapshot());
      if (url.includes("/activity")) return json(200, activityPage());
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, marketBinding({ range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + 24 * HOUR } }));
      return undefined;
    });
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await waitFor(() => expect(document.querySelector("[data-market-layer]")?.textContent ?? "").toContain("BTCUSDT 1h"));
    const texts = dataTexts();
    for (const text of [texts.header, texts.source, texts.layer]) {
      expect(text).toContain("BTCUSDT 1h");
      expect(text).not.toContain("not resolved");
    }
  });
});

/* ----------------------------------------------------------------- #28 */

const THREE_WINDOWS = {
  is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" },
  oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" },
  holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" },
};

function serveRead(requested: Record<string, unknown>) {
  const fixture = readFixture("available");
  const body = { ...(fixture.requestedSpec.body as Record<string, unknown>), requested_spec: requested };
  stub((url, method) => {
    if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
    if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
    if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(200, body);
    if (url.startsWith("/api/v1/quantbt/runs")) return json(200, RUN_PAGE);
    if (url.includes("/exposures")) return json(200, fixture.exposures);
    if (url.includes("/profiles/")) return json(200, fixture.profile);
    if (url.includes("/snapshot")) return json(200, fixture.snapshot);
    if (url.includes("/activity")) return json(200, activityPage(fixture.activity));
    void method;
    return undefined;
  });
  renderAt(`/research/quantbt/ai-native/read-results/${SID}`);
}

describe("#28 · 05 window chip shows three_window_decay windows as published (DX-335)", () => {
  it("chip and band list IS / OOS / holdout verbatim with end exclusive; the title keeps fixed windows are never folds", async () => {
    serveRead({ schema_version: "research.requested-spec.v1", protocol: "three_window_decay", windows: THREE_WINDOWS });
    await waitFor(() => expect(document.querySelector("[data-window-chip]")?.textContent ?? "").toContain("three_window_decay"));
    const chip = document.querySelector("[data-window-chip]") as HTMLElement;
    expect(chip.textContent).toBe(
      "window: three_window_decay · IS 2026-05-01T00:00:00Z → 2026-06-01T00:00:00Z · OOS 2026-06-01T00:00:00Z → 2026-07-01T00:00:00Z · holdout 2026-07-01T00:00:00Z → 2026-07-15T00:00:00Z · end exclusive",
    );
    expect(chip.getAttribute("title")).toContain("fixed windows are never folds");
    const band = document.querySelector("[data-window-band] .an-note") as HTMLElement;
    expect(band.textContent).toContain("IS 2026-05-01T00:00:00Z → 2026-06-01T00:00:00Z");
    expect(band.textContent).toContain("holdout 2026-07-01T00:00:00Z → 2026-07-15T00:00:00Z");
    expect(band.textContent).not.toContain("not published in the requested spec");
  });

  it("neither walk_forward nor windows published: the typed absence stays", async () => {
    serveRead({ schema_version: "research.requested-spec.v1", protocol: "three_window_decay" });
    await waitFor(() => expect(document.querySelector("[data-window-chip]")?.textContent ?? "").toContain("not published in the requested spec"));
  });
});

/* ------------------------------------------------------------ pure parts */

describe("S12-P7 pure parts (DX-335)", () => {
  it("#3 FORMULA_FUNCTIONS is the contract's list; control-api agrees when it can load here", async () => {
    expect([...FORMULA_FUNCTIONS]).toEqual(contractFunctions());
    const contract = (await loadControlApiContract("session.contract")) as unknown as { AI_NATIVE_FORMULA_FUNCTIONS?: readonly string[] } | null;
    if (contract?.AI_NATIVE_FORMULA_FUNCTIONS) expect([...FORMULA_FUNCTIONS]).toEqual([...contract.AI_NATIVE_FORMULA_FUNCTIONS]);
    expect(undeclaredNames(formulaHelp(null).placeholder, FORMULA_FUNCTIONS)).toEqual([]);
    expect(formulaHelp(marketBinding()).inputs).toContain(MKT);
    expect(formulaHelp(marketBinding({ source_kind: "DATASET", dataset_id: "ds" })).inputs).toBe("declared inputs · none · numbers and functions only");
  });

  it("#1 a DATASET refusal keeps the VENUE-or-FIXTURE sentence; a transport failure keeps the fixed sentence", () => {
    const refusal = toAiNativeRefusal(new PortalApiError("Dataset bars are not readable here", 422, "MARKET_BINDING_NOT_RESOLVABLE", "req-ds"));
    const dataset = resolveRefusalText(refusal, "DATASET:crypto-1m");
    expect(dataset.head).toContain("choose a VENUE or FIXTURE context");
    expect(dataset.detail).toBe("MARKET_BINDING_NOT_RESOLVABLE · Dataset bars are not readable here · request_id req-ds");
    const fixture = resolveRefusalText(refusal, "FIXTURE");
    expect(fixture.head).toBe("fixture · synthetic bars · MARKET_BINDING_NOT_RESOLVABLE");
    expect(resolveRefusalText(toAiNativeRefusal(new Error("offline")), "VENUE:OKX").head).not.toContain("VENUE:OKX");
  });

  it("#7 the tab copy: shape-checked read, removed when equal to its base; the notice line names base and head", () => {
    const base = { revision_id: DR(2), source_text: "a", source_digest: sha("a") };
    writeSourceBuffer("usr_a", DFT, base, "ab");
    expect(readSourceBuffer("usr_a", DFT)).toEqual({ base, text: "ab" });
    window.sessionStorage.setItem(sourceBufferKey("usr_a", DFT), "{not json");
    expect(readSourceBuffer("usr_a", DFT)).toBeNull();
    writeSourceBuffer("usr_a", DFT, base, "a");
    expect(window.sessionStorage.getItem(sourceBufferKey("usr_a", DFT))).toBeNull();
    writeSourceBuffer("usr_a", DFT, base, "abc");
    render(
      <MemoryRouter>
        <UnsavedBufferNotice actor="usr_a" draftId={DFT} headRevisionId={DR(3)} reads="Check plan" sessionId={SID} />
      </MemoryRouter>,
    );
    const notice = document.querySelector("[data-unsaved-buffer-notice]") as HTMLElement;
    expect(notice.textContent).toContain(UNSAVED_NOT_CHECKED);
    expect(notice.textContent).toContain(`local buffer on ${DR(2)}`);
    expect(notice.textContent).toContain(`Check plan reads the saved ${DR(3)}`);
    expect(within(notice).getByRole("button", { name: "Save on 02 Write" })).toBeTruthy();
  });

  it("#10/#16 picker words: draft head and ids apart; a run head from the run library's own fields", () => {
    const draft = draftDoc(revisionHeader({ revision_id: DR(4), version_label: "2.0.0", contract_parse: { state: "PARSED", reason_code: null } }), { alpha_id: null });
    expect(draftPickHead(draft)).toBe(`unnamed draft · declared 2.0.0 · head ${new Date(draft.head.created_at_utc_ms).toISOString()} · workspace draft`);
    expect(draftPickIds(draft)).toBe(`${DFT} · ${DR(4)}`);
    expect(runPickHead({ binding: null, instrument: { display: null, availability: { state: "UNAVAILABLE", reason_code: "X" } }, mode: { display: null, key: null, schedule: null, protocol: null, availability: { state: "UNAVAILABLE", reason_code: "X" } } } as never)).toBe(
      "alpha not published · instrument not published",
    );
  });

  it("#12 refused needs a compiled plan with refusals; unknown codes read the neutral words, verbatim", () => {
    const plan = s5IncompletePlan();
    expect(planRefused({ ...plan, compilation_status: "DRAFT" })).toBe(false);
    expect(planRefused({ ...plan, refusals: [] })).toBe(false);
    expect(refusedReason({ refusals: [{ reason_code: "SOMETHING_NEW", field_path: ["x"] }] })).toBe("refused · SOMETHING_NEW · the run authority refused this plan · nothing will run");
  });

  it("#19 marketPinView: resolved only from a binding read of that ref", () => {
    expect(marketPinView(null, null, null)).toEqual({ state: "NONE" });
    expect(marketPinView(MKT, null, null).state).toBe("PINNED");
    expect(marketPinView(MKT, marketBinding({ binding_ref: `mkt_${"b".repeat(20)}` }), null).state).toBe("PINNED");
    expect(marketPinView(MKT, null, { code: "AI_NATIVE_ANALYSIS_NOT_ENABLED", message: "x" })).toMatchObject({ state: "REFUSED", text: `MARKET ${MKT} · pinned · not resolved · AI_NATIVE_ANALYSIS_NOT_ENABLED` });
    expect(marketPinView(MKT, marketBinding(), null)).toMatchObject({ state: "RESOLVED", text: `BTCUSDT 1h · fixture bars · MARKET ${MKT}` });
  });

  it("#28 fixedWindowsOf needs IS, OOS and holdout, strings verbatim", () => {
    const spec = (windows: unknown) => ({ requested_spec: { protocol: "three_window_decay", windows } }) as never;
    expect(fixedWindowsOf(spec(THREE_WINDOWS))).toEqual({
      is: { start: "2026-05-01T00:00:00Z", endExclusive: "2026-06-01T00:00:00Z" },
      oos: { start: "2026-06-01T00:00:00Z", endExclusive: "2026-07-01T00:00:00Z" },
      holdout: { start: "2026-07-01T00:00:00Z", endExclusive: "2026-07-15T00:00:00Z" },
    });
    expect(fixedWindowsOf(spec({ is: THREE_WINDOWS.is, oos: THREE_WINDOWS.oos }))).toBeNull();
    expect(fixedWindowsOf(null)).toBeNull();
  });
});
