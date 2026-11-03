/**
 * S12-P30B · the preference groups P4B left saved but not applied (QF-BE-12, A2 §13.7, DX-P4B-05).
 *
 * UI_FIXTURE lane (fetch stubs, jsdom). `budget_defaults` reaches a form: the analysis budget pre-fills
 * 01 and 02 once per mount and the reader's edit wins; `batch_max_nodes` is a note on the 04 composer, never a
 * stop. The rest has no surface that can honour it, and Settings says so at the field.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule, clearAiNativeStorage } from "../AiNativeModule";
import { preferencesApi } from "../api/aiNativeClient";
import { analysisApi } from "../api/analysisClient";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeAnalysis, AiNativeEvent, AiNativeUserPreferences, AiNativeUserPreferenceValues } from "../api/types";
import { BatchComposer } from "../screens/BatchComposer";
import { FormulaAnalyzeForm } from "../screens/FormulaAnalyze";
import { PreferencesDialog } from "../shell/PreferencesDialog";
import { EMPTY_PREFERENCE_VALUES, PreferencesProvider } from "../state/preferences";
import { composerPreview, emptyComposer, emptyConfig, emptyWindowSet } from "../state/verifyBatchComposer";
import { buildSpec, EMPTY_FORM, scansWholeBinding } from "../state/writeIndicator";
import { json, listPage, marketBinding, MKT, session, SID, writeFixture } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const ACTOR = "usr_p30b";
const DEFAULT_BUDGET = { cpu_ms: 30000, wall_ms: 60000, memory_bytes: 536870912, output_bytes: 16777216 };

function preferences(patch: Partial<AiNativeUserPreferences> = {}, values: Partial<AiNativeUserPreferenceValues> = {}): AiNativeUserPreferences {
  return {
    schema_version: "ai_native.user_preferences.v1",
    user_id: ACTOR,
    seq: 1,
    values: { ...EMPTY_PREFERENCE_VALUES, ...values },
    model_profile: { ref: null, state: "NOT_SET", reason: null },
    budget_limits: { analysis_cpu_ms: 30000, analysis_wall_ms: 60000, analysis_max_bars: 8192, batch_max_nodes: 9 },
    budget_effective: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null },
    budget_clamped: [],
    grants: "NONE",
    updated_at_utc_ms: null,
    etag: "\"prefs-1\"",
    as_of_utc_ms: 1760000000000,
    ...patch,
  };
}

/** The saved value = the effective one (under today's limit). */
function budget(saved: Partial<AiNativeUserPreferences["budget_effective"]>): AiNativeUserPreferences {
  const full = { ...preferences().budget_effective, ...saved };
  return preferences({ budget_effective: full }, { budget_defaults: full });
}

/** Holds a read the test answers itself, so the form can be there before it lands. */
function clientHolding(held: AiNativeUserPreferences | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (held) client.setQueryData(aiNativeKeys.preferences(ACTOR), { body: held, etag: null });
  return client;
}

function formula(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PreferencesProvider actor={ACTOR} enabled={false}>
          <FormulaAnalyzeForm sessionId={SID} draft="how wide" onClose={() => undefined} />
        </PreferencesProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function created() {
  return vi.spyOn(analysisApi, "create").mockResolvedValue({ analysis_id: "an_1", status: "QUEUED" } as unknown as AiNativeAnalysis);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearAiNativeStorage();
});

describe("buildSpec · the budget a form chose", () => {
  const binding = marketBinding();
  const ASKED = { start_inclusive_utc_ms: binding.range.start_inclusive_utc_ms, end_exclusive_utc_ms: binding.range.start_inclusive_utc_ms + 4 * binding.interval_ms };
  const form = { ...EMPTY_FORM, question: "wide bars", value: "0.0150" };

  it("no choice sends the profile's budget and scans the whole binding, as before", () => {
    const built = buildSpec(form, binding, null);
    expect(built.kind === "ok" && built.spec.budget).toEqual(DEFAULT_BUDGET);
    expect(built.kind === "ok" && built.spec.inputs).toMatchObject({ cursor_from: null, max_bars: null });
  });

  it("cpu_ms and wall_ms replace the profile's values one by one; memory and output stay the profile's", () => {
    const built = buildSpec(form, binding, null, { cpu_ms: 20000 });
    expect(built.kind === "ok" && built.spec.budget).toEqual({ ...DEFAULT_BUDGET, cpu_ms: 20000 });
  });

  it("max_bars bounds a whole-binding scan; the range the reader asked wins over it", () => {
    const whole = buildSpec(form, binding, null, { max_bars: 500 });
    expect(whole.kind === "ok" && whole.spec.inputs).toMatchObject({ cursor_from: null, max_bars: 500 });
    const asked = buildSpec(form, binding, ASKED, { max_bars: 2 });
    expect(asked.kind === "ok" && asked.spec.inputs).toMatchObject({ cursor_from: `t:${ASKED.start_inclusive_utc_ms}`, max_bars: 4 });
  });

  it("max bars is offered only over a readable whole binding", () => {
    expect(scansWholeBinding(binding, null)).toBe(true);
    expect(scansWholeBinding(binding, ASKED)).toBe(false);
    expect(scansWholeBinding(null, null)).toBe(false);
    expect(scansWholeBinding({ ...binding, source_kind: "DATASET" }, null)).toBe(false);
  });

  it("max_bars never reaches a formula with no market input", () => {
    const built = buildSpec({ ...EMPTY_FORM, kind: "FORMULA", question: "q", expression: "1 + 2" }, null, null, { max_bars: 500 });
    expect(built.kind === "ok" && built.spec.inputs).toMatchObject({ binding_ref: null, max_bars: null });
  });
});

describe("01 Analyze a formula · budget pre-fill", () => {
  const run = (form: HTMLElement) => {
    fireEvent.change(within(form).getByRole("textbox", { name: /^formula/ }), { target: { value: "1 + 2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Run formula" }));
  };

  it("nothing saved: the form has no budget row and sends the profile's budget", async () => {
    const create = created();
    formula(clientHolding(preferences()));
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    expect(form.querySelector("[data-analysis-budget]")).toBeNull();
    run(form);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0].spec.budget).toEqual(DEFAULT_BUDGET);
  });

  it("the effective values pre-fill, the reader's edit wins for this analysis, and an edit starts a new key", async () => {
    const create = created();
    formula(clientHolding(budget({ analysis_cpu_ms: 20000, analysis_wall_ms: 40000 })));
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    const wall = within(form).getByRole("textbox", { name: "wall_ms" }) as HTMLInputElement;
    expect((within(form).getByRole("textbox", { name: "cpu_ms" }) as HTMLInputElement).value).toBe("20000");
    expect(wall.value).toBe("40000");
    expect(form.querySelector("[data-analysis-budget]")?.textContent).toContain("from your preferences");
    /* No market context on 01: the bars field has nothing to bound. */
    expect(within(form).queryByRole("textbox", { name: "max bars" })).toBeNull();
    run(form);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0].spec.budget).toEqual({ ...DEFAULT_BUDGET, cpu_ms: 20000, wall_ms: 40000 });
    const firstKey = create.mock.calls[0][0].idempotency_key;
    fireEvent.change(wall, { target: { value: "30000" } });
    fireEvent.click(within(form).getByRole("button", { name: "Run formula" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1][0].spec.budget).toEqual({ ...DEFAULT_BUDGET, cpu_ms: 20000, wall_ms: 30000 });
    expect(create.mock.calls[1][0].idempotency_key).not.toBe(firstKey);
  });

  it("the effective value is what fills, never the saved one above today's limit, and the row says it was clamped", () => {
    const held = preferences(
      { budget_effective: { ...preferences().budget_effective, analysis_cpu_ms: 30000 }, budget_clamped: ["analysis_cpu_ms"] },
      { budget_defaults: { ...EMPTY_PREFERENCE_VALUES.budget_defaults, analysis_cpu_ms: 45000 } },
    );
    formula(clientHolding(held));
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    expect((within(form).getByRole("textbox", { name: "cpu_ms" }) as HTMLInputElement).value).toBe("30000");
    expect(form.querySelector("[data-analysis-budget]")?.textContent).toContain("clamped to today's limit");
  });

  it("clamped names the value it is about, and an analysis budget field not on this form is not mentioned", () => {
    const held = preferences(
      { budget_effective: { ...preferences().budget_effective, analysis_cpu_ms: 30000, analysis_wall_ms: 40000 }, budget_clamped: ["analysis_cpu_ms"] },
      { budget_defaults: { ...EMPTY_PREFERENCE_VALUES.budget_defaults, analysis_cpu_ms: 45000, analysis_wall_ms: 40000 } },
    );
    formula(clientHolding(held));
    const row = screen.getByRole("form", { name: "Analyze a formula" }).querySelector("[data-analysis-budget]");
    expect(row?.textContent).toContain("cpu_ms clamped to today's limit");
    expect(row?.textContent).not.toContain("wall_ms clamped");
  });

  it("a clamped max bars says nothing over cpu and wall on a form that does not show it", () => {
    const held = preferences(
      { budget_effective: { ...preferences().budget_effective, analysis_cpu_ms: 20000, analysis_max_bars: 8192 }, budget_clamped: ["analysis_max_bars"] },
      { budget_defaults: { ...EMPTY_PREFERENCE_VALUES.budget_defaults, analysis_cpu_ms: 20000, analysis_max_bars: 9000 } },
    );
    formula(clientHolding(held));
    const row = screen.getByRole("form", { name: "Analyze a formula" }).querySelector("[data-analysis-budget]");
    expect(row?.textContent).toContain("from your preferences");
    expect(row?.textContent).not.toContain("clamped");
  });

  it("the reader's edit of a clamped value ends the clamped note: the value is no longer the clamped one", () => {
    const held = preferences(
      { budget_effective: { ...preferences().budget_effective, analysis_cpu_ms: 30000 }, budget_clamped: ["analysis_cpu_ms"] },
      { budget_defaults: { ...EMPTY_PREFERENCE_VALUES.budget_defaults, analysis_cpu_ms: 45000 } },
    );
    formula(clientHolding(held));
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    fireEvent.change(within(form).getByRole("textbox", { name: "cpu_ms" }), { target: { value: "25000" } });
    expect(form.querySelector("[data-analysis-budget]")?.textContent).not.toContain("clamped");
  });

  it("a value above today's limit or not a whole number stops here in words; nothing is sent", async () => {
    const create = created();
    formula(clientHolding(budget({ analysis_cpu_ms: 20000 })));
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    fireEvent.change(within(form).getByRole("textbox", { name: "cpu_ms" }), { target: { value: "30001" } });
    run(form);
    expect(await screen.findByText(/cpu_ms · a whole number from 1 to 30000/)).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox", { name: "cpu_ms" }), { target: { value: "2.5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Run formula" }));
    expect(await screen.findByText(/cpu_ms · a whole number from 1 to 30000/)).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  });

  it("an emptied field goes back to the profile's value", async () => {
    const create = created();
    formula(clientHolding(budget({ analysis_cpu_ms: 20000 })));
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    fireEvent.change(within(form).getByRole("textbox", { name: "cpu_ms" }), { target: { value: " " } });
    run(form);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0].spec.budget).toEqual(DEFAULT_BUDGET);
  });

  it("applied once: a read that lands late fills the form, a later revision does not write over the reader", async () => {
    const client = clientHolding(null);
    formula(client);
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    expect(form.querySelector("[data-analysis-budget]")).toBeNull();
    act(() => client.setQueryData(aiNativeKeys.preferences(ACTOR), { body: budget({ analysis_cpu_ms: 20000 }), etag: null }));
    const cpu = (await within(form).findByRole("textbox", { name: "cpu_ms" })) as HTMLInputElement;
    expect(cpu.value).toBe("20000");
    fireEvent.change(cpu, { target: { value: "15000" } });
    act(() => client.setQueryData(aiNativeKeys.preferences(ACTOR), { body: budget({ analysis_cpu_ms: 10000 }), etag: null }));
    await act(async () => undefined);
    expect(cpu.value).toBe("15000");
  });
});

describe("02 Analyze this · budget pre-fill", () => {
  function write(held: AiNativeUserPreferences, activity: AiNativeEvent[] = []) {
    const fixture = writeFixture("study");
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = (init?.method ?? "GET").toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, method, body });
        if (url === `${API}/preferences`) return json(200, held, { ETag: held.etag });
        if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, fixture.bars, { ETag: fixture.bars.etag });
        if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, fixture.binding);
        if (url.startsWith(`${API}/analyses?`)) return json(200, { schema_version: "ai_native.analysis_list.v1", session_id: SID, items: [], next_cursor: null, as_of_utc_ms: 1 });
        if (url.includes("/exposures")) return json(200, fixture.exposures);
        if (url.includes("/snapshot")) return json(200, fixture.snapshot);
        if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: activity, next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
        if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "month partitions", datasets: [] });
        return json(200, listPage([session()]));
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/research/quantbt/ai-native/write/${SID}`]}>
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return calls;
  }

  async function openAnalyze() {
    await waitFor(() => expect(document.querySelector("[data-market-pane]")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Actions list" })).getByRole("button", { name: "Analyze this" }));
    return screen.getByRole("form", { name: "Analyze this" });
  }

  it("the whole binding: max bars fills and goes out; the scope line stops saying whole binding", async () => {
    write(budget({ analysis_cpu_ms: 20000, analysis_max_bars: 500 }));
    const form = await openAnalyze();
    await waitFor(() => expect(within(form).getByRole("textbox", { name: "max bars" })).toBeTruthy());
    expect((within(form).getByRole("textbox", { name: "max bars" }) as HTMLInputElement).value).toBe("500");
    expect(form.textContent).not.toContain("whole binding");
    expect(form.textContent).toContain("at most 500 bars from the start");
    fireEvent.change(within(form).getByRole("textbox", { name: "max bars" }), { target: { value: " " } });
    expect(form.textContent).toContain("whole binding");
  });

  it("a clamped max bars is named on the form that shows it", async () => {
    const full = budget({ analysis_cpu_ms: 20000, analysis_max_bars: 8192 });
    write({ ...full, budget_clamped: ["analysis_max_bars"] });
    const form = await openAnalyze();
    await within(form).findByRole("textbox", { name: "max bars" });
    expect(form.querySelector("[data-analysis-budget]")?.textContent).toContain("max bars clamped to today's limit");
  });

  it("the reader's question goes out with the budget of the form", async () => {
    const calls = write(budget({ analysis_cpu_ms: 20000, analysis_max_bars: 500 }));
    const form = await openAnalyze();
    await within(form).findByRole("textbox", { name: "max bars" });
    fireEvent.change(within(form).getByRole("textbox", { name: "question" }), { target: { value: "how wide" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "threshold" }), { target: { value: "0.01" } });
    fireEvent.click(within(form).getByRole("button", { name: "Analyze this" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/analyses"))).toBe(true));
    const sent = calls.find((call) => call.method === "POST" && call.url.endsWith("/analyses"))?.body as { spec: { budget: unknown; inputs: unknown } };
    expect(sent.spec.budget).toEqual({ ...DEFAULT_BUDGET, cpu_ms: 20000 });
    expect(sent.spec.inputs).toMatchObject({ cursor_from: null, max_bars: 500 });
  });

  it("layout.details_drawer OPEN opens nothing on entry: the modal stays the reader's own click", async () => {
    write(preferences({}, { layout: { context_panel: null, details_drawer: "OPEN", landing: null } }));
    await waitFor(() => expect(document.querySelector("[data-market-pane]")).not.toBeNull());
    await act(async () => undefined);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("04 batch composer · batch_max_nodes", () => {
  const typed = () => {
    const base = emptyComposer();
    const set = emptyWindowSet();
    return { ...base, windowSets: [{ ...set, key: "w1" }], configs: [{ ...emptyConfig(), key: "a" }, { ...emptyConfig(), key: "b" }] };
  };

  it("no default, or a grid within it: the preview reads as before", () => {
    const plain = composerPreview(typed());
    expect(composerPreview(typed(), null)).toBe(plain);
    expect(composerPreview(typed(), 2)).toBe(plain);
  });

  it("above the default: the preview says so and that it is a note, not a limit", () => {
    expect(composerPreview(typed(), 1)).toBe(`${composerPreview(typed())} · above your default of 1 node · a note, not a limit`);
  });

  it("the composer reads the effective default, not the saved value, and Check batch plan stays the composer's own", () => {
    const held = preferences(
      { budget_effective: { ...preferences().budget_effective, batch_max_nodes: 1 }, budget_clamped: ["batch_max_nodes"] },
      { budget_defaults: { ...EMPTY_PREFERENCE_VALUES.budget_defaults, batch_max_nodes: 5 } },
    );
    render(
      <QueryClientProvider client={clientHolding(held)}>
        <MemoryRouter>
          <PreferencesProvider actor={ACTOR} enabled={false}>
            <BatchComposer inputs={typed()} onChange={() => undefined} sources={[]} sourcesNote={null} knownRuns={[]} reuseCandidates={new Map()} state={{ enabled: true, reason: null, detail: null }} pending={false} onCheck={() => undefined} status={null} reuseLines={[]} refusal={null} />
          </PreferencesProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(document.querySelector("[data-batch-preview]")?.textContent).toContain("above your default of 1 node");
    expect((screen.getByRole("button", { name: "Check batch plan" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Settings · a saved value nothing can honour says so at the field", () => {
  function settings(held: AiNativeUserPreferences) {
    render(
      <QueryClientProvider client={clientHolding(held)}>
        <MemoryRouter>
          <PreferencesProvider actor={ACTOR} enabled={false}>
            <PreferencesDialog onClose={() => undefined} />
          </PreferencesProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return screen.getByRole("dialog", { name: "Settings" });
  }
  const notice = (dialog: HTMLElement, field: string) => dialog.querySelector(`[data-not-honoured="${field}"]`)?.textContent ?? null;
  const choice = (dialog: HTMLElement, field: string) => dialog.querySelector(`[data-would-not-honour="${field}"]`)?.textContent ?? null;

  it("not set, or a value the screens already behave as: no notice", () => {
    const dialog = settings(
      preferences({}, {
        layout: { context_panel: null, details_drawer: "CLOSED", landing: null },
        chart_view: { default_range: null, price_scale: null, volume_pane: "HIDDEN" },
        display: { theme: null, density: null, time_zone: "UTC", language: "en" },
      }),
    );
    expect(dialog.querySelectorAll("[data-not-honoured]")).toHaveLength(0);
  });

  it("each saved value with no surface names why, under its own field, and the field points at it", () => {
    const dialog = settings(
      preferences({}, {
        layout: { context_panel: null, details_drawer: "OPEN", landing: null },
        chart_view: { default_range: null, price_scale: null, volume_pane: "SHOWN" },
        display: { theme: "DARK", density: "COMPACT", time_zone: "LOCAL", language: "en" },
      }),
    );
    expect(notice(dialog, "layout.details_drawer")).toContain("modal");
    expect(notice(dialog, "chart_view.volume_pane")).toContain("no volume pane");
    expect(notice(dialog, "display.theme")).toContain("Display menu");
    expect(notice(dialog, "display.density")).toContain("Display menu");
    expect(notice(dialog, "display.time_zone")).toContain("UTC");
    expect(notice(dialog, "display.language")).toBeNull();
    const select = within(dialog).getByRole("combobox", { name: "time zone" });
    expect(document.getElementById(select.getAttribute("aria-describedby") ?? "")?.textContent).toBe(notice(dialog, "display.time_zone"));
  });

  it("an unsaved choice never claims to be saved: it reads not saved, and the saved notice waits for the save", async () => {
    const save = vi.spyOn(preferencesApi, "save").mockImplementation(async (request) => ({
      schema_version: "ai_native.user_preferences_save.v1",
      preferences: preferences({ seq: 2 }, request.values),
      replayed: false,
    }));
    const dialog = settings(preferences());
    const select = within(dialog).getByRole("combobox", { name: "volume pane" });
    fireEvent.change(select, { target: { value: "SHOWN" } });
    expect(notice(dialog, "chart_view.volume_pane")).toBeNull();
    expect(choice(dialog, "chart_view.volume_pane")).toContain("not saved");
    expect(choice(dialog, "chart_view.volume_pane")).toContain("no volume pane");
    expect(document.getElementById(select.getAttribute("aria-describedby") ?? "")?.textContent).toBe(choice(dialog, "chart_view.volume_pane"));
    fireEvent.change(select, { target: { value: "HIDDEN" } });
    expect(choice(dialog, "chart_view.volume_pane")).toBeNull();
    fireEvent.change(select, { target: { value: "SHOWN" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(notice(dialog, "chart_view.volume_pane")).toContain("saved SHOWN · not honoured"));
    expect(choice(dialog, "chart_view.volume_pane")).toBeNull();
  });

  it("a saved value stays named while the form moves away from it, until the save", () => {
    const dialog = settings(preferences({}, { display: { theme: "DARK", density: null, time_zone: null, language: null } }));
    expect(notice(dialog, "display.theme")).toContain("saved DARK · not honoured");
    const select = within(dialog).getByRole("combobox", { name: "theme" });
    fireEvent.change(select, { target: { value: "" } });
    expect(notice(dialog, "display.theme")).toContain("saved DARK · not honoured");
    expect(choice(dialog, "display.theme")).toBeNull();
    fireEvent.change(select, { target: { value: "LIGHT" } });
    expect(notice(dialog, "display.theme")).toContain("saved DARK · not honoured");
    expect(choice(dialog, "display.theme")).toContain("not saved");
    expect(select.getAttribute("aria-describedby")?.split(" ")).toHaveLength(2);
  });

  it("budget defaults say what reads them; the applied line lists them", () => {
    const dialog = settings(preferences());
    expect(dialog.querySelector("[data-budget-use]")?.textContent).toContain("Analyze forms");
    expect(dialog.querySelector("[data-budget-use]")?.textContent).toContain("batch composer");
    // A3-E (A3 §11.3): the agent's analysis is capped by the same saved values; the old "keeps the server's default" is gone.
    expect(dialog.querySelector("[data-budget-use]")?.textContent).toContain("cap an analysis the agent asks for (the lower value wins");
    expect(dialog.querySelector("[data-budget-use]")?.textContent).not.toContain("server's default");
    expect(dialog.querySelector("[data-preferences-applied]")?.textContent).toContain("analysis budget");
    expect([...dialog.querySelectorAll("[data-not-applied]")].map((row) => row.textContent).join(" ")).not.toContain("budget_defaults");
    /* The list is what this version can do, shown with nothing saved: it does not call anything saved. */
    expect([...dialog.querySelectorAll("[data-not-applied]")].map((row) => row.textContent).join(" ")).not.toContain("saved");
  });
});
