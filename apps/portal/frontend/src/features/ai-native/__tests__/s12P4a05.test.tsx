/**
 * S12-P4A · screen 05 Read results: the controls the S12 qualification
 * matrix listed as MISSING / NO_OP / BY_DESIGN_ROUTED_ELSEWHERE, each driven
 * by a click and checked against the request it sends or the route it opens
 * (UI_FIXTURE lane: fetch is stubbed; nothing here is a real-lane receipt).
 *
 *  - QF-05-13 a result metric opens its source context; Back marks the row.
 *  - QF-05-14 Run Library and Lineage open through navigation.resolve; an
 *    entry from the Run Library keeps the session's run and lane.
 *  - QF-05-05 Open in Compare picks a second run (Run Library page, the
 *    pinned run excluded) and opens Research Compare in pair mode.
 *  - QF-05-20 cancel lives on Run Progress: 05 opens it for the pinned run.
 *  - QF-05-21 dock Check / Update chart / Review changes route to 03 / 02;
 *    Snapshot is gone; the chart legend hides a layer as presentation.
 *  - QF-05-06 / QF-05-07 Save lesson waits for the readout; the decision
 *    radio needs the server's decisions.create row.
 *  - QF-05-22 / QF-SH-09 navigation goes by the server's row for that target.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { ActionAffordance, AiNativeEvent, AiNativeReadout } from "../api/types";
import { NAVIGATION_TARGETS } from "../routes";
import { CANCEL_ON_PROGRESS, COMPARE_NO_ALPHA, DECISION_NOT_OFFERED, DOCK_ROUTES, LESSON_READOUT_PENDING } from "../screens/ReadResults";
import { reasonText } from "../state/axes";
import { affordance, json, listPage, readFixture, RUN_A, RUN_B, s7Fixture, session, SID, type ReadFixture } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
type Override = (url: string, method: string) => Response | undefined;

const RUN_ITEM = (run_id: string, label: string) => ({
  run_id,
  display_label: label,
  status: "COMPLETED",
  status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } },
  created_at_utc_ms: 1760000000000,
});
const RUN_PAGE = {
  schema_version: "research.run-library.v1",
  read_authority: "PORTAL_PERSISTED_RESEARCH",
  items: [RUN_ITEM(RUN_A, "R-WFO-1"), RUN_ITEM(RUN_B, "R-WFO-2")],
  page: { limit: 50, total_rows: 2, filtered_rows: 2, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
};

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

function serve(fixture: ReadFixture & { readout?: AiNativeReadout }, extra?: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const answer = extra?.(url, method);
      if (answer) return answer;
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
      if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(fixture.requestedSpec.status, fixture.requestedSpec.body);
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, RUN_PAGE);
      if (url.includes("/readout") && fixture.readout) return json(200, fixture.readout, { ETag: fixture.readout.etag });
      if (url.includes("/exposures")) return json(200, fixture.exposures);
      if (url.includes("/profiles/")) return json(200, fixture.profile);
      if (url.includes("/snapshot")) return json(200, fixture.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(fixture.activity));
      return json(200, listPage([session()]));
    }),
  );
}

/** A landing screen that says where it is, what state it was handed and can go Back. */
function Marker({ name }: { name: string }) {
  const params = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <div data-testid="marker">{`${name} ${Object.values(params).join(" ")}`.trim()}</div>
      <div data-testid="marker-search">{location.search}</div>
      <div data-testid="marker-state">{JSON.stringify(location.state ?? null)}</div>
      <button type="button" onClick={() => navigate(-1)}>
        Go back
      </button>
    </div>
  );
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/:runId/evidence" element={<Marker name="hub" />} />
          <Route path="/research/quantbt/runs/:runId/progress" element={<Marker name="progress" />} />
          <Route path="/research/quantbt/runs" element={<Marker name="run-library" />} />
          <Route path="/research/quantbt/alphas/:alphaId/compare" element={<Marker name="compare" />} />
          <Route path="/research/quantbt/ai-native/next/:sessionId" element={<Marker name="next" />} />
          <Route path="/research/quantbt/ai-native/refine/:sessionId" element={<Marker name="refine" />} />
          <Route path="/research/quantbt/ai-native/write/:sessionId" element={<Marker name="write" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const READ = `/research/quantbt/ai-native/read-results/${SID}`;

async function openRead(fixture: ReadFixture & { readout?: AiNativeReadout }, extra?: Override) {
  serve(fixture, extra);
  renderAt(READ);
  await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
  await waitFor(() => expect(document.querySelector("[data-results-grid] [data-result-row]")).not.toBeNull());
}

function withActions(fixture: ReadFixture, extra: ActionAffordance[]): ReadFixture {
  return { ...fixture, snapshot: { ...fixture.snapshot, available_actions: [...fixture.snapshot.available_actions, ...extra] } };
}
/* S12-A3I (F63): the rows the dock tools' targets perform (every feature on). */
const withDockRows = (fixture: ReadFixture) =>
  withActions(fixture, (["authoring.validate", "preview.request", "proposal.apply", "experiments.approve"] as const).map((action_id) => affordance({ action_id, effect_class: "PREVIEW_CANDIDATE" })));


beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P4A · 05 source context and return (QF-05-13, QF-05-14)", () => {
  it("a result metric opens the run's Evidence Hub; Back returns to 05 with that row marked and the results pane kept", async () => {
    await openRead(readFixture("available"));
    const open = document.querySelector('[data-result-open="TRADE_COUNT"]') as HTMLButtonElement;
    expect(open.getAttribute("aria-label")).toContain("open source of TRADE_COUNT");
    fireEvent.click(open);
    expect((await screen.findByTestId("marker")).textContent).toBe(`hub ${RUN_A}`);
    expect(JSON.parse(screen.getByTestId("marker-state").textContent ?? "null")).toEqual({ return_context: { origin: "ai_native_read", ref: SID } });
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(document.querySelector('[data-result-row="TRADE_COUNT"]')?.getAttribute("aria-current")).toBe("true"));
    expect(document.querySelectorAll("[data-focused]")).toHaveLength(1);
    /* The pane is the reader's (view state); the run and lane are the session's pins: nothing was written to come back. */
    expect(screen.getByRole("tab", { name: "QuantBT Results" }).getAttribute("aria-selected")).toBe("true");
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("without a pinned run no metric offers a source link", async () => {
    const fixture = readFixture("available");
    serve({ ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [] } } });
    renderAt(READ);
    await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
    expect(document.querySelector("[data-result-open]")).toBeNull();
  });

  it("Run Library opens the library; Lineage opens 06 carrying a return context to 05", async () => {
    await openRead(readFixture("available"));
    fireEvent.click(screen.getByRole("button", { name: "QuantBT Run Library" })); // S12-P30A (walk-through #15)
    expect((await screen.findByTestId("marker")).textContent).toBe("run-library");
    cleanup();
    vi.unstubAllGlobals();

    await openRead(readFixture("available"));
    fireEvent.click(screen.getByRole("button", { name: "Lineage" }));
    expect((await screen.findByTestId("marker")).textContent).toBe(`next ${SID}`);
    expect(JSON.parse(screen.getByTestId("marker-state").textContent ?? "null")).toEqual({ return_context: { origin: "ai_native_read", ref: SID } });
  });

  it("an entry from the Run Library opens the session's 05 with its run and lane, and draws Back to Run Library", async () => {
    serve(readFixture("available"));
    renderAt(`/research/quantbt/ai-native/enter?target=ai_native_read&ref=${SID}&from=run_library`);
    await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector("[data-run-line]")?.textContent).toBe(RUN_A));
    expect((document.querySelector("[data-return-link]") as HTMLElement).textContent).toBe("Back to Run Library");
    expect((screen.getByRole("combobox", { name: "Evidence lane" }) as HTMLSelectElement).value).toBe("HISTORICAL");
  });

  it("W3A: an entry from Attempt Lineage opens the session's 05 with its pins, offers the lineage's run (never pins it) and draws Back to Attempt Lineage", async () => {
    serve(readFixture("available"));
    renderAt(`/research/quantbt/ai-native/enter?target=ai_native_read&ref=${SID}&run=${RUN_B}&from=attempt_lineage&from_ref=alpha-w3a`);
    await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector("[data-run-line]")?.textContent).toBe(RUN_A));
    expect((document.querySelector("[data-return-link]") as HTMLElement).textContent).toBe("Back to Attempt Lineage");
    expect(screen.getByRole("button", { name: `Pin ${RUN_B}` })).toBeTruthy();
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });
});

describe("S12-P4A · 05 Open in Compare (QF-05-05)", () => {
  it("S12-P11: offers only the completed runs of the pinned alpha (Research Compare is alpha-scoped; a run of another alpha answered 404)", async () => {
    await openRead(readFixture("available"));
    fireEvent.click(screen.getByRole("button", { name: "Open in Compare" }));
    const picker = await waitFor(() => document.querySelector("[data-compare-picker]") as HTMLElement);
    await waitFor(() => expect(picker.querySelector(`[data-compare-run="${RUN_B}"]`)).not.toBeNull());
    const list = calls.filter((call) => call.method === "GET" && /^\/api\/v1\/quantbt\/runs\?/.test(call.url)).map((call) => new URL(call.url, "http://cell").searchParams);
    expect(list.some((params) => params.getAll("alpha").length === 1 && params.get("status") === "COMPLETED")).toBe(true);
    expect(picker.textContent).toContain("completed runs of");
  });

  it("lists the other runs of the library (never the pinned one) and opens Research Compare in pair mode for the pinned alpha", async () => {
    await openRead(readFixture("available"));
    fireEvent.click(screen.getByRole("button", { name: "Open in Compare" }));
    await waitFor(() => expect(document.querySelector("[data-compare-picker]")).not.toBeNull());
    const picker = document.querySelector("[data-compare-picker]") as HTMLElement;
    await waitFor(() => expect(picker.querySelector(`[data-compare-run="${RUN_B}"]`)).not.toBeNull());
    expect(picker.querySelector(`[data-compare-run="${RUN_A}"]`)).toBeNull();
    expect(picker.querySelector(`[data-compare-open="${RUN_B}"]`)?.getAttribute("href")).toBe(`/research/quantbt/runs/${RUN_B}/evidence`);
    fireEvent.click(within(picker).getByRole("button", { name: "Compare with this run" }));
    if (Object.prototype.hasOwnProperty.call(NAVIGATION_TARGETS, "research_compare")) {
      expect((await screen.findByTestId("marker")).textContent).toContain("compare");
      expect(screen.getByTestId("marker-search").textContent).toContain(`runs=${RUN_A},${RUN_B}`);
    } else {
      /* Until the shared `research_compare` target exists the dispatcher refuses it, visibly; nothing is opened or computed. */
      await waitFor(() => expect(document.querySelector("[data-results-nav-refusal]")?.textContent).toContain("not opened"));
    }
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("without an alpha pin Compare is disabled with its typed reason", async () => {
    const fixture = readFixture("available");
    await openRead({ ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } } });
    const button = screen.getByRole("button", { name: "Open in Compare" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(document.body.textContent).toContain(`Open in Compare · ${COMPARE_NO_ALPHA}`);
  });
});

describe("S12-P4A · 05 routed controls (QF-05-20, QF-05-21, QF-SH-09)", () => {
  it("Open Run Progress opens the pinned run's progress screen, where cancel lives", async () => {
    await openRead(readFixture("available"));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const open = screen.getByRole("button", { name: "Open Run Progress" });
    expect(open.getAttribute("title")).toBe(CANCEL_ON_PROGRESS);
    fireEvent.click(open);
    expect((await screen.findByTestId("marker")).textContent).toBe(`progress ${RUN_A}`);
  });

  it("a disabled run_progress row keeps Open Run Progress disabled with the server's reason; another target's row never gates it", async () => {
    const disabled = affordance({ action_id: "navigation.resolve", enabled: false, reason_code: "AI_NATIVE_REASON_RUN_TERMINAL", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "run_progress", ref: RUN_A } });
    await openRead(withActions(readFixture("available"), [disabled]));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(screen.getByRole("button", { name: "Open Run Progress" }).hasAttribute("disabled")).toBe(true);
    expect(document.body.textContent).toContain(`Open Run Progress · ${reasonText("AI_NATIVE_REASON_RUN_TERMINAL")}`);
    cleanup();
    vi.unstubAllGlobals();

    const other = affordance({ action_id: "navigation.resolve", enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "alpha_import", ref: null } });
    await openRead(withActions(readFixture("available"), [other]));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Run Progress" }));
    expect((await screen.findByTestId("marker")).textContent).toBe(`progress ${RUN_A}`);
  });

  it("dock Check opens 03 and Update chart / Review changes open 02 on this session; Snapshot is not drawn", async () => {
    expect(DOCK_ROUTES.map((tool) => [tool.label, tool.target])).toEqual([
      ["Check", "ai_native_refine"],
      ["Update chart", "ai_native_write"],
      ["Review changes", "ai_native_write"],
    ]);
    await openRead(withDockRows(readFixture("available")));
    expect(screen.queryByRole("button", { name: "Snapshot" })).toBeNull();
    const tools = screen.getByRole("group", { name: "Results toolbar" });
    fireEvent.click(within(tools).getByRole("button", { name: "Check" }));
    expect((await screen.findByTestId("marker")).textContent).toBe(`refine ${SID}`);
    cleanup();
    vi.unstubAllGlobals();

    await openRead(withDockRows(readFixture("available")));
    fireEvent.click(within(screen.getByRole("group", { name: "Results toolbar" })).getByRole("button", { name: "Update chart" }));
    expect((await screen.findByTestId("marker")).textContent).toBe(`write ${SID}`);
  });

  it("Branch opens 06 Next on this session; Pause / Steer are tasks.control (S12-P4B)", async () => {
    await openRead(readFixture("available"));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const group = screen.getByRole("group", { name: "Agent controls" });
    expect(within(group).getByRole("button", { name: "Pause" }).getAttribute("data-action-id")).toBe("tasks.control"); // S12-P4B
    expect(within(group).getByRole("button", { name: "Pause" }).getAttribute("data-reason-kind")).not.toBe("NOT_BUILT");
    fireEvent.click(within(group).getByRole("button", { name: "Branch" }));
    expect((await screen.findByTestId("marker")).textContent).toBe(`next ${SID}`);
  });
});

describe("S12-P4A · 05 lesson gates (QF-05-06, QF-05-07)", () => {
  it("with the readout offered but not read, the Actions Save lesson is disabled with its reason (it opened nothing before)", async () => {
    const fixture = s7Fixture("available");
    serve(fixture, (url) => (url.includes("/readout") ? json(503, { error: { code: "AI_NATIVE_UPSTREAM_UNAVAILABLE", message: "x" } }) : undefined));
    renderAt(READ);
    await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
    await waitFor(() => expect(calls.some((call) => call.url.includes("/readout"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const pop = document.querySelector("[data-actions-popover]") as HTMLElement;
    const lesson = within(pop).getByRole("button", { name: "Save lesson" });
    expect(lesson.hasAttribute("disabled")).toBe(true);
    expect(within(pop).getByText(`Save lesson · ${LESSON_READOUT_PENDING}`).getAttribute("data-reason-kind")).toBe("SOURCE_INVALID");
  });

  it("the decision radio is disabled with a typed reason when the snapshot offers no decisions.create; enabled when it does", async () => {
    const base = s7Fixture("available");
    const without = { ...base, snapshot: { ...base.snapshot, available_actions: base.snapshot.available_actions.filter((row) => row.action_id !== "decisions.create") } };
    serve(without);
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-memory-readout]")).not.toBeNull());
    const card = document.querySelector("[data-memory-readout]") as HTMLElement;
    fireEvent.click(await within(card).findByRole("button", { name: "Save lesson" }));
    const form = screen.getByRole("form", { name: "Save lesson" });
    const radios = within(form).getAllByRole("radio");
    expect(radios[1].hasAttribute("disabled")).toBe(true);
    const reason = document.getElementById(radios[1].getAttribute("aria-describedby") as string);
    expect(reason?.textContent).toContain(DECISION_NOT_OFFERED);
    expect(reason?.getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    cleanup();
    vi.unstubAllGlobals();

    serve(base);
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-memory-readout]")).not.toBeNull());
    fireEvent.click(await within(document.querySelector("[data-memory-readout]") as HTMLElement).findByRole("button", { name: "Save lesson" }));
    expect(within(screen.getByRole("form", { name: "Save lesson" })).getAllByRole("radio")[1].hasAttribute("disabled")).toBe(false);
  });
});

describe("S12-P4A · 05 navigation by the target's own row (QF-05-22)", () => {
  it("the Next line opens 06 through navigation.resolve even when another target's row is disabled; a disabled ai_native_next row refuses with its reason", async () => {
    const other = affordance({ action_id: "navigation.resolve", enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "alpha_import", ref: null } });
    const base = s7Fixture("available");
    serve({ ...base, snapshot: { ...base.snapshot, available_actions: [other, ...base.snapshot.available_actions] } });
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-next-line]")).not.toBeNull());
    fireEvent.click(document.querySelector("[data-next-line]") as HTMLElement);
    expect((await screen.findByTestId("marker")).textContent).toBe(`next ${SID}`);
    cleanup();
    vi.unstubAllGlobals();

    const closed = affordance({ action_id: "navigation.resolve", enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "ai_native_next", ref: SID } });
    serve({ ...base, snapshot: { ...base.snapshot, available_actions: [closed, ...base.snapshot.available_actions.filter((row) => row.action_id !== "drafts.create")] } });
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-next-line]")).not.toBeNull());
    fireEvent.click(document.querySelector("[data-next-line]") as HTMLElement);
    await waitFor(() => expect(document.body.textContent).toContain(`not opened · ${reasonText("AI_NATIVE_REASON_PERMISSION")}`));
    expect(screen.queryByTestId("marker")).toBeNull();
  });
});
