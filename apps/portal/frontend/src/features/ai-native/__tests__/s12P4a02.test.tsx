/**
 * S12-P4A · screen 02 Write indicator: the controls the S12 action matrix
 * found unmapped, no-op or skipping their published affordance.
 *
 *  - QF-02-02 Reject proposal: click → POST reject → the server's REJECTED
 *    receipt; an absent `proposal.reject` row disables it with its reason.
 *  - QF-02-01/-04/-05/-07/-19: Apply, Undo, Update chart, Save, Blank study
 *    read their own affordance; absent = disabled (NOT_ENABLED), no request.
 *  - QF-02-09 Clear range: PATCH context unpinning the asked range.
 *  - QF-02-11 Next / First bars page: the bars read with and without cursor.
 *  - QF-02-22 Continue analysis: focuses the session's latest analysis.
 *  - QF-02-23 dock Check / Run with QuantBT: navigation.resolve, Check
 *    carrying the exact head revision (RefineEntryState).
 *  - QF-02-30 composer rows route to 05 / 06 / 04 / New Run (bound) or say
 *    their typed reason; `Indicators` / `Snapshot` are removed.
 *  - QF-SH-09 Activity Branch opens 06; Pause / Steer are tasks.control (S12-P4B).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatasetRouteMemory } from "../../../research/datasetClient";
import { AiNativeModule } from "../AiNativeModule";
import type { ActionAffordance, AiNativeEvent } from "../api/types";
import { NOT_OFFERED } from "../state/drafts";
import { WRITE_PRECONDITIONS } from "../screens/WriteIndicator";
import { changeSource, sourceText } from "./sourceEditorTestUtils";
import {
  affordance,
  AGENT_TRN,
  analysisList,
  ASKED_REF,
  DFT,
  DR,
  ev,
  exposurePage,
  json,
  listPage,
  MKT,
  pathAFixture,
  PP,
  proposalCard,
  session,
  SID,
  writeFixture,
  type PathAFixture,
  type WriteFixture,
} from "./fixtures";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

const API = "/api/v1/quantbt/ai-native";
const WRITE = `/research/quantbt/ai-native/write/${SID}`;
const CATALOG = { schema_version: "research.dataset-catalog.v1", coverage_rule: "month partitions", datasets: [] };

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

function proposalEvent(sequence = 2): AiNativeEvent {
  return {
    ...ev(
      "tool.call.completed",
      { tool_call_id: "tc_propose_2", name: "draft.propose_change", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: `${PP} proposed`, card: proposalCard() },
      sequence,
    ),
    turn_id: AGENT_TRN,
  } as AiNativeEvent;
}

type AnyFixture = WriteFixture & Partial<Pick<PathAFixture, "draft" | "revisions" | "list" | "proposal" | "previews">>;
type Override = (url: string, method: string, body: unknown) => Response | undefined;

/** One server for Path A and Path B fixtures (the reads a fixture lacks answer 404). */
function serve(state: AnyFixture, extra?: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const answer = extra?.(url, method, body);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      const revision = state.revisions?.find((item) => url === `${API}/drafts/${DFT}/revisions/${item.revision_id}`);
      if (revision && method === "GET") return json(200, revision, { ETag: `"rev-${revision.revision_id}"` });
      if (state.draft && url === `${API}/drafts/${DFT}` && method === "GET") return json(200, state.draft, { ETag: state.draft.etag });
      if (state.list && url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, state.list, { ETag: state.list.etag });
      if (url.startsWith(`${API}/proposals/${PP}`) && method === "GET") return state.proposal ? json(200, state.proposal) : json(404, { error: { code: "PROPOSAL_NOT_READABLE", message: "x" }, request_id: "r" });
      const preview = state.previews?.find((item) => url.startsWith(`${API}/previews/${item.preview_id}`));
      if (preview && method === "GET") return json(200, preview, { ETag: preview.etag });
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, state.bars, { ETag: state.bars.etag });
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, state.binding);
      if (url.startsWith(`${API}/analyses?`)) return json(200, analysisList(state.analyses));
      const doc = state.analyses.find((item) => url.startsWith(`${API}/analyses/${item.analysis_id}`));
      if (doc && method === "GET" && !url.includes("/rows")) return json(200, doc, { ETag: doc.etag });
      if (url.includes("/exposures")) return json(200, exposurePage([]));
      if (url.includes("/snapshot")) return json(200, state.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(state.activity));
      if (url.includes("/context") && method === "PATCH") {
        return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: state.snapshot.context.manifest, pinned_refs: [] });
      }
      return json(200, listPage([session()]));
    }),
  );
}

function Where() {
  const location = useLocation();
  return <div data-testid="where">{`${location.pathname}${location.search}`}</div>;
}
function Landing() {
  const location = useLocation();
  return <div data-testid="landing">{`${location.pathname}${location.search} ${JSON.stringify(location.state ?? null)}`}</div>;
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/refine/*" element={<Landing />} />
          <Route path="/research/quantbt/ai-native/verify/*" element={<Landing />} />
          <Route path="/research/quantbt/ai-native/read-results/*" element={<Landing />} />
          <Route path="/research/quantbt/ai-native/next/*" element={<Landing />} />
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/new" element={<Landing />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function pathA(view: "proposal" | "applied", actions?: (current: readonly ActionAffordance[]) => ActionAffordance[]): PathAFixture {
  const state = pathAFixture(view);
  state.activity = [...state.activity, proposalEvent()];
  if (actions) state.snapshot = { ...state.snapshot, available_actions: actions(state.snapshot.available_actions) };
  return state;
}
const without = (...ids: string[]) => (current: readonly ActionAffordance[]) => current.filter((action) => !ids.includes(action.action_id));

async function openPathA(state: PathAFixture, extra?: Override) {
  serve(state, extra);
  renderAt(WRITE);
  await waitFor(() => expect(document.querySelector("[data-chart-scene]")).not.toBeNull());
}
async function openStudy(state: AnyFixture, extra?: Override) {
  serve(state, extra);
  renderAt(WRITE);
  await waitFor(() => expect(document.querySelector("[data-market-pane]")).not.toBeNull());
}

async function proposalCardEl(): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-proposal-card="${PP}"] [data-proposal-chip]`)).not.toBeNull());
  return document.querySelector(`[data-proposal-card="${PP}"]`) as HTMLElement;
}
/** Waits until the element exists (throws while it is missing, so waitFor retries). */
async function found(selector: string): Promise<HTMLElement> {
  return waitFor(() => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`no ${selector}`);
    return element as HTMLElement;
  });
}
function posts(fragment: string): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.includes(fragment));
}
const where = () => screen.getByTestId("where").textContent ?? "";

function openActions(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  return screen.getByRole("group", { name: "Actions list" });
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetDatasetRouteMemory();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("S12-P4A · 02 proposal writes read their own affordance", () => {
  it("QF-02-02 Reject posts proposal.reject once and shows the server's REJECTED receipt", async () => {
    const state = pathA("proposal");
    await openPathA(state, (url, method) =>
      method === "POST" && url === `${API}/proposals/${PP}/reject`
        ? json(200, { ...state.proposal, state: "REJECTED", decided_at_utc_ms: 1760000600000 })
        : undefined,
    );
    const card = await proposalCardEl();
    const reject = within(card).getByRole("button", { name: "Reject" }) as HTMLButtonElement;
    expect(reject.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(reject);
    });
    await waitFor(() => expect(posts(`/proposals/${PP}/reject`)).toHaveLength(1));
    expect(typeof (posts(`/proposals/${PP}/reject`)[0].body as { idempotency_key: string }).idempotency_key).toBe("string");
    await waitFor(() => expect(document.querySelector("[data-live-region]")?.textContent).toContain(`reject · ${PP} · REJECTED`));
  });

  it("QF-02-02 / QF-02-01 an absent proposal.reject or proposal.apply row disables the control with its NOT_ENABLED reason and sends nothing", async () => {
    await openPathA(pathA("proposal", without("proposal.reject", "proposal.apply")));
    const card = await proposalCardEl();
    const reject = within(card).getByRole("button", { name: "Reject" }) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    const reason = within(card).getByText(`Reject · ${NOT_OFFERED.reject}`);
    expect(reason.getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    const header = document.querySelector("[data-header-cta]") as HTMLElement;
    expect((within(header).getByRole("button", { name: "Apply change" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(header).getByText(NOT_OFFERED.apply).getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    fireEvent.click(reject);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("QF-02-05 / QF-02-07 without preview.request / drafts.save_revision rows, Update chart and Save are disabled with the typed reason", async () => {
    await openPathA(pathA("applied", without("preview.request", "drafts.save_revision")));
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    const tools = await waitFor(() => screen.getAllByRole("group", { name: "Editor toolbar" })[0]);
    const update = within(tools).getByRole("button", { name: "Update chart" }) as HTMLButtonElement;
    expect(update.disabled).toBe(true);
    const textbox = await screen.findByRole("textbox", { name: "Source" });
    changeSource(textbox, `${sourceText(textbox)}\n# edit`);
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByText(NOT_OFFERED.save)).toBeTruthy();
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("QF-02-04 Undo follows draft.restore: absent → disabled with its reason", async () => {
    const state = pathA("applied", without("draft.restore"));
    await openPathA(state);
    const card = await proposalCardEl();
    const undo = (await waitFor(() => within(card).getByRole("button", { name: /^Undo to / }))) as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    expect(within(card).getByText(new RegExp(NOT_OFFERED.restore)).getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    fireEvent.click(undo);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("QF-02-19 cold entry: a published drafts.create row enables Blank study and posts one drafts.create", async () => {
    const state = pathA("proposal");
    state.snapshot = { ...state.snapshot, axes: { ...state.snapshot.axes, draft: undefined, proposal: null, preview: undefined } };
    state.activity = state.activity.slice(0, 1);
    await openPathA(state, (url, method) => (method === "POST" && url === `${API}/drafts` ? json(409, { error: { code: "AI_NATIVE_DRAFTS_NOT_ENABLED", message: "off" }, request_id: "r" }) : undefined));
    const cold = await found("[data-cold-entry]");
    const blank = within(cold).getByRole("button", { name: "Blank study" }) as HTMLButtonElement;
    expect(blank.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(blank);
    });
    await waitFor(() => expect(posts(`${API}/drafts`)).toHaveLength(1));
    expect(posts(`${API}/drafts`)[0].body).toMatchObject({ origin: { kind: "BLANK" }, session_id: SID });
    /* Not optimistic: a refused create draws the refusal, never a draft. */
    await waitFor(() => expect(within(cold).getByText(/Blank study · not created/)).toBeTruthy());
  });
});

describe("S12-P4A · 02 range, bars paging and cold entry", () => {
  it("QF-02-09 Clear range unpins the asked range through context.update and re-reads the snapshot", async () => {
    const state = writeFixture("ask-region");
    state.snapshot = { ...state.snapshot, available_actions: [...state.snapshot.available_actions, affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })] };
    await openStudy(state);
    const clear = await screen.findByRole("button", { name: "Clear range" });
    const before = calls.filter((call) => call.url.includes("/snapshot")).length;
    await act(async () => {
      fireEvent.click(clear);
    });
    const patch = await waitFor(() => {
      const found = calls.find((call) => call.method === "PATCH" && call.url.includes("/context"));
      expect(found).toBeDefined();
      return found as Call;
    });
    expect(patch.body).toMatchObject({ unpin: [{ ref_kind: "UI_SELECTION", ref: ASKED_REF }] });
    expect((patch.body as { pin?: unknown }).pin).toBeUndefined();
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/snapshot")).length).toBeGreaterThan(before));
  });

  it("QF-02-11 Next bars page reads the next cursor; First bars page reads the first page again", async () => {
    const state = writeFixture("study");
    state.bars = { ...state.bars, next_cursor: "bc_next_page_1" };
    await openStudy(state);
    fireEvent.click(await screen.findByRole("button", { name: "Next bars page" }));
    await waitFor(() => expect(calls.some((call) => call.url.includes(`/market-context/${MKT}/bars`) && call.url.includes("cursor=bc_next_page_1"))).toBe(true));
    const first = await screen.findByRole("button", { name: "First bars page" });
    const beforeFirst = calls.length;
    fireEvent.click(first);
    await waitFor(() => expect(screen.queryByRole("button", { name: "First bars page" })).toBeNull());
    expect(calls.slice(beforeFirst).some((call) => call.url.includes("cursor="))).toBe(false);
  });

  it("QF-02-22 Continue analysis keeps the session's latest analysis in focus on the conversation tab", async () => {
    const state = writeFixture("study");
    await openStudy(state);
    const cold = document.querySelector("[data-cold-entry]") as HTMLElement;
    const resume = within(cold).getByRole("button", { name: "Continue analysis" }) as HTMLButtonElement;
    await waitFor(() => expect(resume.disabled).toBe(false));
    fireEvent.click(resume);
    const id = state.analyses[0].analysis_id;
    await waitFor(() => expect(document.querySelector(`[data-analysis-card="${id}"]`)?.className).toContain("an-focus"));
    expect(screen.getByRole("tab", { name: "Conversation" }).getAttribute("aria-selected")).toBe("true");
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });
});

describe("S12-P4A · 02 navigations go through navigation.resolve", () => {
  it("QF-02-23 dock Check opens 03 with the exact head revision; Run with QuantBT opens 04 on the session", async () => {
    const state = pathA("applied");
    await openPathA(state);
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    const tools = await waitFor(() => screen.getAllByRole("group", { name: "Editor toolbar" })[0]);
    fireEvent.click(within(tools).getByRole("button", { name: "Check" }));
    const landing = await screen.findByTestId("landing");
    expect(landing.textContent).toContain(`/research/quantbt/ai-native/refine/${SID}`);
    expect(landing.textContent).toContain(`"revision_id":"${state.draft.head.revision_id}"`);
    expect(landing.textContent).toContain(`"draft_id":"${DFT}"`);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
    cleanup();

    await openPathA(pathA("applied"));
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    const tools2 = await waitFor(() => screen.getAllByRole("group", { name: "Editor toolbar" })[0]);
    fireEvent.click(within(tools2).getByRole("button", { name: "Run with QuantBT" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/ai-native/verify/${SID}`));
  });

  it("QF-02-30 a first version names its alpha at registration: the draft row keeps none, New Run binds the receipt's", async () => {
    const registered = pathA("applied");
    registered.draft = { ...registered.draft, alpha_id: null, registration: { state: "DRAFT", alpha_version_id: "av_s12p20_1_0_0", registration_id: "reg_s12p20" } };
    await openPathA(registered, (url) => (url.includes("/authoring/registrations/reg_s12p20") ? json(200, { registration_id: "reg_s12p20", alpha_id: "s12p20", alpha_version_id: "av_s12p20_1_0_0" }) : undefined));
    const list = openActions();
    fireEvent.click(await within(list).findByRole("button", { name: "Send to full verification" }));
    await waitFor(() => expect(where()).toBe("/research/quantbt/runs/new?alpha=s12p20&av=av_s12p20_1_0_0"));
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("QF-02-30 removes the Indicators and Snapshot decorations from the chart toolbar", async () => {
    await openStudy(writeFixture("study"));
    const toolbar = document.querySelector("[data-chart-toolbar]") as HTMLElement;
    expect(within(toolbar).queryByRole("button", { name: "Indicators" })).toBeNull();
    expect(within(toolbar).queryByRole("button", { name: "Snapshot" })).toBeNull();
    /* No NOT_BUILT reason is drawn anywhere (S12-P4B closed the last ones). */
    expect(document.querySelectorAll('[data-reason-kind~="NOT_BUILT"]').length).toBe(0);
  });

  it("QF-02-30 composer rows: typed preconditions without the facts, then each opens its screen (05 · 06 · 04 · New Run bound)", async () => {
    await openStudy(writeFixture("study"));
    let list = openActions();
    expect(within(list).getByText(`Compare with baseline · ${WRITE_PRECONDITIONS.compare}`).getAttribute("data-reason-kind")).toBe("PRECONDITION");
    expect(within(list).getByText(`Keep this, try another direction · ${WRITE_PRECONDITIONS.keep}`)).toBeTruthy();
    expect(within(list).getByText(`Run this batch · ${WRITE_PRECONDITIONS.batch}`)).toBeTruthy();
    expect(within(list).getByText(`Send to full verification · ${WRITE_PRECONDITIONS.verify}`).getAttribute("data-reason-kind")).toBe("SOURCE_INVALID");
    cleanup();

    /* A pinned run, a draft and a plan: the rows open the screens where they run. */
    const pinned = pathA("applied");
    pinned.snapshot = {
      ...pinned.snapshot,
      context: { ...pinned.snapshot.context, pinned_refs: [...pinned.snapshot.context.pinned_refs, { ref_kind: "RUN", ref: "run_s12p4a02" }] },
      axes: { ...pinned.snapshot.axes, plan: { experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", seq: 1, compilation_status: "READY_TO_APPROVE", derived: "CURRENT", registered_source: null } as never },
    };
    for (const [label, path] of [
      ["Compare with baseline", `/research/quantbt/ai-native/read-results/${SID}`],
      ["Keep this, try another direction", `/research/quantbt/ai-native/next/${SID}`],
      ["Run this batch", `/research/quantbt/ai-native/verify/${SID}`],
    ] as const) {
      await openPathA(pinned);
      list = openActions();
      fireEvent.click(within(list).getByRole("button", { name: label }));
      await waitFor(() => expect(where()).toBe(path));
      expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
      cleanup();
    }

    /* A registered draft: New Run opens bound to its exact version; nothing is submitted. */
    const registered = pathA("applied");
    registered.draft = { ...registered.draft, alpha_id: "sma_regime_example", registration: { state: "DRAFT", alpha_version_id: "av_s12p4a02_1_0_0", registration_id: null } };
    await openPathA(registered);
    list = openActions();
    fireEvent.click(within(list).getByRole("button", { name: "Send to full verification" }));
    await waitFor(() => expect(where()).toBe("/research/quantbt/runs/new?alpha=sma_regime_example&av=av_s12p4a02_1_0_0"));
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("QF-SH-09 Activity Branch opens 06 on the session; Pause and Steer are tasks.control (S12-P4B), never NOT_BUILT", async () => {
    await openStudy(writeFixture("study"));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const group = screen.getByRole("group", { name: "Agent controls" });
    const pause = within(group).getByRole("button", { name: "Pause" });
    expect(pause.getAttribute("data-action-id")).toBe("tasks.control"); // S12-P4B: Pause is tasks.control now, never NOT_BUILT
    expect(pause.getAttribute("data-reason-kind")).not.toBe("NOT_BUILT");
    fireEvent.click(within(group).getByRole("button", { name: "Branch" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/ai-native/next/${SID}`));
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("DR(1) stays the proposal base the Reject title names (no regression of the card copy)", async () => {
    await openPathA(pathA("proposal"));
    const card = await proposalCardEl();
    expect(within(card).getByRole("button", { name: "Reject" }).getAttribute("title")).toContain(DR(1));
  });
});
