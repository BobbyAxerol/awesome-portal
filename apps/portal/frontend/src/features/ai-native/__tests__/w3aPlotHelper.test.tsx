/**
 * W3A · QF-02-25 (A2 §9.4 Plot helper / binding / Inputs; BR-51, A3 U-R6): the smallest "Plot helper" control on 02 Plots.
 * The person names one helper call of the entrypoint and its arguments from the revision contract's own inputs (columns and
 * parameter_space names, with the source's cast); Save writes one revision through the existing `drafts.save_revision`
 * (POST drafts/{id}/revisions with the head's bytes unchanged and the binding plus a HELPER layer). The preview worker proves the
 * call (a lookalike is refused there, typed); nothing here computes a value. UI_FIXTURE lane (fetch stubs); the real spec is
 * `qe-a3b-helper-preview.real-spec.ts` (the bind step through this control).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatasetRouteMemory } from "../../../research/datasetClient";
import { AiNativeModule } from "../AiNativeModule";
import { argumentOptions, HELPER_ARGS_MAX, helperLayer, helperProblem, PLOT_HELPER_COPY } from "../state/plotHelper";
import { PlotHelperForm } from "../screens/PlotHelperForm";
import { analysisList, DFT, DR, exposurePage, json, listPage, MKT, pathAFixture, plotBindingDoc, S4_SOURCE_CANDIDATE, session, SID, type PathAFixture } from "./fixtures";
import { contractDoc, s4Parameters } from "./s11B1Fixtures";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
const API = "/api/v1/quantbt/ai-native";
const WRITE = `/research/quantbt/ai-native/write/${SID}`;
const ACTIVITY = { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 };

describe("I2 disabled argument controls explain their actual precondition", () => {
  const open = (contract: ReturnType<typeof contractDoc> | null) => {
    render(<PlotHelperForm contract={contract} binding={null} blocked={null} onSave={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.open }));
  };
  it("names a missing contract on Add argument", () => {
    open(null);
    const button = screen.getByRole("button", { name: PLOT_HELPER_COPY.addArg }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe(PLOT_HELPER_COPY.noContract);
  });
  it("names an empty list on Remove argument, then clears that reason after adding", () => {
    open(contractDoc(s4Parameters()));
    const button = screen.getByRole("button", { name: PLOT_HELPER_COPY.removeArg }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("There are no helper arguments to remove.");
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.addArg }));
    expect(button.disabled).toBe(false);
    expect(button.title).toBe("");
  });
  it("names the argument limit and re-enables Add after removing one", () => {
    open(contractDoc(s4Parameters()));
    const button = screen.getByRole("button", { name: PLOT_HELPER_COPY.addArg }) as HTMLButtonElement;
    for (let i = 0; i < HELPER_ARGS_MAX; i++) fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect(button.title).toBe(`Maximum ${HELPER_ARGS_MAX} helper arguments reached.`);
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.removeArg }));
    expect(button.disabled).toBe(false);
    expect(button.title).toBe("");
  });
});
type Override = (url: string, method: string, body: unknown) => Response | undefined;

function serve(state: PathAFixture, extra?: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const answer = extra?.(url, method, body);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "x", datasets: [] });
      if (url === `${API}/drafts/${DFT}/revisions/${DR(2)}/contract`) return json(200, contractDoc(s4Parameters()));
      const revision = state.revisions.find((item) => url === `${API}/drafts/${DFT}/revisions/${item.revision_id}`);
      if (revision && method === "GET") return json(200, revision);
      if (url === `${API}/drafts/${DFT}` && method === "GET") return json(200, state.draft, { ETag: state.draft.etag });
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, state.list, { ETag: state.list.etag });
      if (url.startsWith(`${API}/proposals/`) && method === "GET") return state.proposal ? json(200, state.proposal) : json(404, { error: { code: "PROPOSAL_NOT_READABLE", message: "x" }, request_id: "r" });
      const preview = state.previews.find((item) => url.startsWith(`${API}/previews/${item.preview_id}`));
      if (preview && method === "GET") return json(200, preview, { ETag: preview.etag });
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, state.bars);
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, state.binding);
      if (url.startsWith(`${API}/analyses?`)) return json(200, analysisList([]));
      if (url.includes("/exposures")) return json(200, exposurePage([]));
      if (url.includes("/snapshot")) return json(200, state.snapshot);
      if (url.includes("/activity")) return json(200, ACTIVITY);
      if (url === `${API}/drafts/${DFT}/revisions` && method === "POST") {
        return json(201, { schema_version: "ai_native.draft_write_receipt.v1", replayed: false, draft_id: DFT, revision: { revision_id: DR(3), seq: 3 } });
      }
      return json(200, listPage([session()]));
    }),
  );
}

async function openPlots(state = pathAFixture("applied"), extra?: Override) {
  serve(state, extra);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[WRITE]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelector("[data-chart-scene]")).not.toBeNull());
  fireEvent.click(screen.getByRole("tab", { name: "Plots" }));
  await waitFor(() => expect(document.querySelector("[data-binding-row]")).not.toBeNull());
}
const posts = () => calls.filter((call) => call.method === "POST" && call.url === `${API}/drafts/${DFT}/revisions`);
const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const pick = (name: string, value: string) => fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
const saveButton = () => screen.getByRole("button", { name: PLOT_HELPER_COPY.save }) as HTMLButtonElement;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetDatasetRouteMemory();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("W3A · QF-02-25 the helper layer, pure", () => {
  it("argument choices come from the contract (columns, then each parameter with the source's casts); the layer is the U-R6 HELPER shape", () => {
    const contract = contractDoc(s4Parameters());
    const options = argumentOptions(contract);
    expect(options.map((option) => option.label).slice(0, 5)).toEqual(["close", "close[:-1]", "fast", "int(fast)", "float(fast)"]);
    const layer = helperLayer({ callSite: "Indicators.sma", args: ["h:close:prev", "p:fast:int"], pane: 1, layerId: "sma", label: "" }, contract);
    expect(layer).toEqual({
      layer_id: "sma", kind: "HELPER", call_site: "Indicators.sma", output_field: "return", pane: 1, unit: "source", timestamp_rule: "BAR_CLOSE", alignment: "SAME_BAR",
      helper_args: [{ kind: "HISTORY", column: "close", start: null, stop: -1 }, { kind: "PIN", name: "fast", cast: "int" }],
      presentation: { stroke: "dashed", label: "Indicators.sma(close[:-1], int(fast))" },
    });
  });

  it("names what is missing: a helper that is not a symbol, the entrypoint, no argument, a layer id the binding holds or the grammar refuses", () => {
    const contract = contractDoc(s4Parameters());
    const base = { callSite: "Indicators.sma", args: ["h:close:prev"], pane: 1, layerId: "sma", label: "" };
    const binding = plotBindingDoc();
    expect(helperProblem(base, contract, binding)).toBeNull();
    expect(helperProblem({ ...base, callSite: "Indicators.sma(" }, contract, binding)).toBe(PLOT_HELPER_COPY.notSymbol);
    expect(helperProblem({ ...base, callSite: "generate_signals" }, contract, binding)).toBe(PLOT_HELPER_COPY.entrypoint);
    expect(helperProblem({ ...base, args: [] }, contract, binding)).toBe(PLOT_HELPER_COPY.noArgs);
    expect(helperProblem({ ...base, layerId: "target" }, contract, binding)).toBe(PLOT_HELPER_COPY.layerTaken);
    expect(helperProblem({ ...base, layerId: "A b" }, contract, binding)).toBe(PLOT_HELPER_COPY.layerGrammar);
    expect(helperProblem(base, null, binding)).toBe(PLOT_HELPER_COPY.noContract);
  });
});

describe("W3A · QF-02-25 Plot helper on 02 Plots", () => {
  it("binds Indicators.sma(close[:-1], int(fast)): one drafts.save_revision with the head's bytes, the target layer kept and the HELPER layer added", async () => {
    await openPlots();
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.open }));
    const form = await waitFor(() => {
      const element = document.querySelector("[data-plot-helper]");
      if (!element) throw new Error("no form");
      return element as HTMLElement;
    });
    expect(form.textContent).toContain(PLOT_HELPER_COPY.proof);
    await waitFor(() => expect(saveButton().disabled).toBe(true));
    fireEvent.change(field("Helper"), { target: { value: "Indicators.sma" } });
    expect(document.body.textContent).toContain(`${PLOT_HELPER_COPY.save} · ${PLOT_HELPER_COPY.noArgs}`);
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.addArg }));
    pick("Argument 1", "h:close:prev");
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.addArg }));
    pick("Argument 2", "p:fast:int");
    expect(field("Layer id").value).toBe("sma");
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await act(async () => {
      fireEvent.click(saveButton());
    });
    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = posts()[0]!.body as { expected_head_revision_id: string; source_text: string; plot_binding: { layers: unknown[] }; idempotency_key: string };
    expect(body.expected_head_revision_id).toBe(DR(2));
    expect(body.source_text).toBe(S4_SOURCE_CANDIDATE);
    expect(body.plot_binding.layers).toEqual([
      plotBindingDoc().layers[0],
      { layer_id: "sma", kind: "HELPER", call_site: "Indicators.sma", output_field: "return", pane: 1, unit: "source", timestamp_rule: "BAR_CLOSE", alignment: "SAME_BAR",
        helper_args: [{ kind: "HISTORY", column: "close", start: null, stop: -1 }, { kind: "PIN", name: "fast", cast: "int" }], presentation: { stroke: "dashed", label: "Indicators.sma(close[:-1], int(fast))" } },
    ]);
    expect(body.idempotency_key).toBeTruthy();
    await waitFor(() => expect(document.querySelector("[data-plot-helper-note]")?.textContent).toContain(`${DR(3)} saved`));
    expect(calls.filter((call) => call.method !== "GET" && !call.url.endsWith(`/drafts/${DFT}/revisions`))).toHaveLength(0);
  });

  it("a refusal is said verbatim with its code; nothing else is written", async () => {
    await openPlots(pathAFixture("applied"), (url, method) =>
      url === `${API}/drafts/${DFT}/revisions` && method === "POST"
        ? json(422, { error: { code: "BINDING_HELPER_NOT_SUPPORTED", message: "A layer is the entrypoint's signal_notional, or a HELPER layer" }, request_id: "req_w3a" })
        : undefined,
    );
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.open }));
    fireEvent.change(await waitFor(() => field("Helper")), { target: { value: "Indicators.sma" } });
    await waitFor(() => expect((screen.getByRole("button", { name: PLOT_HELPER_COPY.addArg }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: PLOT_HELPER_COPY.addArg }));
    pick("Argument 1", "h:close:prev");
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await act(async () => {
      fireEvent.click(saveButton());
    });
    await waitFor(() => expect(document.querySelector("[data-plot-helper-note]")?.textContent).toContain("BINDING_HELPER_NOT_SUPPORTED"));
    expect(posts()).toHaveLength(1);
  });

  it("a registered (read-only) head offers no Plot helper: the reason is said", async () => {
    const state = pathAFixture("applied");
    state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: "av_x", registration_id: null } };
    state.snapshot = { ...state.snapshot, axes: { ...state.snapshot.axes, draft: { ...state.snapshot.axes.draft!, registration: { state: "DRAFT", alpha_version_id: "av_x" } } } };
    await openPlots(state);
    const open = screen.getByRole("button", { name: PLOT_HELPER_COPY.open }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    expect(document.body.textContent).toContain(`${PLOT_HELPER_COPY.open} · ${PLOT_HELPER_COPY.readOnly}`);
  });
});
