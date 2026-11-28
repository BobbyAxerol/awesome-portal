/**
 * S2-A1 · screen 05 Read results: the five fixture views of spec 05 §8.3 as
 * server payloads (DX-84), the lane switch as a `context.update`, `Save
 * lesson` blocked and sent (DX-83), the disabled reasons of spec 05 §5 /
 * DX-86, the Evidence Hub / replay navigation, the Details drawer and the
 * accessibility facts of spec 05 §8.5.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent } from "../api/types";
import {
  CTA_LABEL,
  COMPARE_REASON,
  EVIDENCE_PENDING_REASON,
  NEXT_LINE,
  NO_RUN_REASON,
  PREPARE_REASON,
  RETRY_REVIEW_REASON,
  COMPARE_BASELINE_REASON, // S11-A1
  replayTitle, // S11-A1
} from "../screens/ReadResults";
import { LIBRARY_DIALOG } from "../shell/LibraryDialog"; // S11-A1
import { readPlotRows } from "../state/readSurfaces"; // S11-A1
import type { EvidenceHub } from "../../../research/evidenceClient"; // A4 T_FIX (F88)
import { hubKeepsReading, hubReadDelay, useRunEvidence } from "../state/useRunEvidence"; // A4 T_FIX (F89)
import { aiNativeKeys } from "../api/queryKeys"; // A4 T_FIX (F89)
import { renderHook } from "@testing-library/react"; // A4 T_FIX (F89)
import { applyActivityItem, EMPTY_PROJECTION } from "../state/conversation";
import {
  buildLesson,
  evidenceView,
  hubLaneRead,
  lanePatch,
  LESSON_NO_ALPHA,
  LESSON_NO_RECEIPT,
  mergeReadiness,
  NOT_IN_SESSION_REFUSED,
  pinnedLane,
  UNSOURCED_BLOCKED,
} from "../state/readResults";
import {
  AGENT_TRN,
  ALPHA,
  ASM_ID,
  ATT,
  CURRENT_OP,
  DCN_ID,
  EXP_CURRENT_ID,
  EXP_ID,
  evidenceHub,
  FIXED_WINDOWS,
  OBS_ID,
  OBS_SAVED_ID,
  TID,
  TRN,
  json,
  listPage,
  observation,
  readFixture,
  readReceipt,
  RUN_A,
  REVISION,
  session,
  SID,
  toolCompletedWithReceipt,
  type ReadFixture,
  type ReadView,
  AN_AGENT,
  AN_RESCOPED,
  AN_STUDY,
  AN_TIMEOUT,
  INT_APPROVAL,
  MKT,
  RSV_1,
  writeFixture,
  barsPage, // S11-A1
  marketBinding, // S11-A1
} from "./fixtures";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

const RUN_PAGE = {
  schema_version: "research.run-library.v1",
  read_authority: "PORTAL_PERSISTED_RESEARCH",
  items: [
    { run_id: RUN_A, display_label: "R-WFO-1", status: "COMPLETED", status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } }, created_at_utc_ms: 1760000000000 },
  ],
  page: { limit: 50, total_rows: 1, filtered_rows: 1, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
};

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

type Override = (url: string, method: string, body: unknown) => Response | undefined;

function serve(fixture: ReadFixture, extra?: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const answer = extra?.(url, method, body);
      if (answer) return answer;
      /* F-01: the browser's own Research reads of the pinned run. */
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
      if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(fixture.requestedSpec.status, fixture.requestedSpec.body);
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, RUN_PAGE);
      if (url.includes("/exposures")) return json(200, fixture.exposures);
      if (url.includes("/profiles/")) return json(200, fixture.profile);
      if (url.includes("/snapshot")) return json(200, fixture.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(fixture.activity));
      if (url.includes("/context") && method === "PATCH") {
        return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: fixture.snapshot.context.manifest, pinned_refs: [] });
      }
      return json(200, listPage([session()]));
    }),
  );
}

function RunMarker({ screen: name }: { screen: string }) {
  const { runId } = useParams();
  return <div data-testid="run-screen">{`${name} ${runId}`}</div>;
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/:runId/evidence" element={<RunMarker screen="hub" />} />
          <Route path="/research/quantbt/runs/:runId/execute" element={<RunMarker screen="execute" />} />
          <Route path="/research/quantbt/runs/new" element={<div data-testid="new-run">new run</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const READ = `/research/quantbt/ai-native/read-results/${SID}`;

async function openView(view: ReadView, extra?: Override) {
  serve(readFixture(view), extra);
  const utils = renderAt(READ);
  /* The readout appears once the snapshot pins a run; the receipts arrive with the Activity read. */
  await waitFor(() => expect(document.querySelector("[data-receipt-card]")).not.toBeNull());
  await waitFor(() => expect(document.querySelector("[data-readout-card]")).not.toBeNull());
  return utils;
}

function row(key: string): HTMLElement {
  const element = document.querySelector(`[data-result-row="${key}"] .v`);
  if (!element) throw new Error(`no result row ${key}`);
  return element as HTMLElement;
}

function ref(key: string): string | null {
  return document.querySelector(`[data-result-row="${key}"] [data-result-ref]`)?.textContent ?? null;
}

function readout(): HTMLElement {
  return document.querySelector("[data-readout-card]") as HTMLElement;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------ pure parts */

describe("05 selectors", () => {
  it("keeps receipts once per tool call, on SUCCEEDED and FAILED outcomes alike", () => {
    const failed = toolCompletedWithReceipt(3, readReceipt({ operation_id: CURRENT_OP, ref: { run_id: RUN_A, lane: "CURRENT_SOURCE" }, absence: { code: "RESEARCH_CURRENT_SOURCE_CONFLICT", detail: "x", lane_state: "PENDING_RETENTION" } }), { outcome: "FAILED" });
    const state = [toolCompletedWithReceipt(2, readReceipt(), { toolCallId: "tc_a" }), failed, toolCompletedWithReceipt(4, readReceipt(), { toolCallId: "tc_a" })].reduce(applyActivityItem, EMPTY_PROJECTION);
    expect(state.receipts.map((entry) => [entry.toolCallId, entry.outcome])).toEqual([
      ["tc_a", "SUCCEEDED"],
      ["tc_receipt_3", "FAILED"],
    ]);
    expect(state.evidence).toEqual([]);
  });

  it("reads readiness per run and lane and never lets one lane answer for the other", () => {
    const fold = (events: AiNativeEvent[]) => events.reduce(applyActivityItem, EMPTY_PROJECTION);
    expect(evidenceView(EMPTY_PROJECTION, null, "HISTORICAL").readiness).toBe("UNBOUND");
    expect(evidenceView(EMPTY_PROJECTION, RUN_A, "HISTORICAL").readiness).toBe("NOT_READ");
    const historicalOnly = fold([toolCompletedWithReceipt(2, readReceipt())]);
    expect(evidenceView(historicalOnly, RUN_A, "HISTORICAL")).toMatchObject({ readiness: "AVAILABLE", revision: REVISION });
    expect(evidenceView(historicalOnly, RUN_A, "CURRENT_SOURCE").readiness).toBe("NOT_READ");
    const pending = fold([toolCompletedWithReceipt(2, readReceipt({ absence: { code: "PENDING_RUN_EVIDENCE", detail: "x" } }))]);
    expect(evidenceView(pending, RUN_A, "HISTORICAL")).toMatchObject({ readiness: "PENDING", code: "PENDING_RUN_EVIDENCE" });
    const cut = fold([toolCompletedWithReceipt(2, readReceipt({ complete: false, continuation: "c1" }))]);
    expect(evidenceView(cut, RUN_A, "HISTORICAL").readiness).toBe("PARTIAL");
    const notPublished = fold([toolCompletedWithReceipt(2, readReceipt({ absence: { code: "NOT_PUBLISHED", detail: "x" } }))]);
    expect(evidenceView(notPublished, RUN_A, "HISTORICAL")).toMatchObject({ readiness: "ABSENT", code: "NOT_PUBLISHED" });
  });

  it("A4 T_FIX (F88): the Hub's NOT_PUBLISHED answer for a run still in progress is evidence pending; for a run no longer in progress it is absent", () => {
    const notPublished = { state: "NOT_PUBLISHED" as const, reason_code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" };
    const running = { ...evidenceHub({ values: null }), availability: notPublished, lifecycle: { vocabulary: "research.run-status-vocabulary.v1" as const, durable_status: "RUNNING" as const, display_status: "RUNNING" as const, phase: "IN_PROGRESS" as const, terminal_outcome: null, availability: { state: "AVAILABLE" as const, reason_code: null } } } as unknown as EvidenceHub;
    expect(hubLaneRead({ state: "ready", value: running }, RUN_A)).toMatchObject({ state: "rows", readiness: "PENDING", code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" });
    const failed = { ...running, lifecycle: { ...running.lifecycle!, durable_status: "FAILED" as const, display_status: "FAILED" as const, phase: "TERMINAL" as const, terminal_outcome: "FAILED" as const } } as EvidenceHub;
    expect(hubLaneRead({ state: "ready", value: failed }, RUN_A)).toMatchObject({ state: "rows", readiness: "ABSENT", code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" });
    /* The pending readiness reaches the view through mergeReadiness: a lane nothing has read yet takes the Hub's word. */
    expect(mergeReadiness({ readiness: "NOT_READ", code: null, laneState: null, revision: null, receipt: null, card: null }, hubLaneRead({ state: "ready", value: running }, RUN_A)).readiness).toBe("PENDING");
  });

  it("A4 T_FIX (F89): the Hub of a run still in progress is read again on Screen 04's cadence until it is no longer in progress; a settled Hub is read once", async () => {
    const notPublished = { state: "NOT_PUBLISHED" as const, reason_code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" };
    const inProgress = { vocabulary: "research.run-status-vocabulary.v1" as const, durable_status: "RUNNING" as const, display_status: "RUNNING" as const, phase: "IN_PROGRESS" as const, terminal_outcome: null, availability: { state: "AVAILABLE" as const, reason_code: null } };
    const running = { ...evidenceHub({ values: null }), availability: notPublished, lifecycle: inProgress } as unknown as EvidenceHub;
    const settled = { ...evidenceHub({ values: { sharpe: "1.1", mdd: "0.1", trades: "12" } }), lifecycle: { ...inProgress, durable_status: "COMPLETED" as const, display_status: "COMPLETED" as const, phase: "TERMINAL" as const, terminal_outcome: "COMPLETED" as const } } as unknown as EvidenceHub;
    /* The predicate and the delay: 04's first delay while in progress, no read otherwise (no lifecycle block included). */
    expect(hubKeepsReading(running)).toBe(true);
    expect(hubKeepsReading(settled)).toBe(false);
    expect(hubKeepsReading(undefined)).toBe(false);
    expect(hubKeepsReading({ ...settled, lifecycle: undefined } as unknown as EvidenceHub)).toBe(false);
    expect(hubReadDelay(running, 0)).toBe(2000);
    expect(hubReadDelay(running, 1)).toBe(4000);
    expect(hubReadDelay(running, 9)).toBe(10000);
    expect(hubReadDelay(settled, 0)).toBe(false);
    /* The hook wires the delay into the Hub query: in progress → the query polls; once settled → it stops. */
    let hubBody: EvidenceHub = running;
    const hubCalls: string[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) {
        hubCalls.push(url);
        return json(200, hubBody);
      }
      if (url.includes(`/research/runs/${RUN_A}/requested-spec`)) return json(200, { requested_spec: {} });
      return json(404, { code: "NOT_FOUND" });
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useRunEvidence({ actor: "u1", workspaceKey: "ws", workspaceId: "ws_1", runId: RUN_A, lane: "HISTORICAL", readSample: false }), { wrapper });
    await waitFor(() => expect(result.current.hub.state).toBe("ready"));
    const query = client.getQueryCache().find({ queryKey: aiNativeKeys.research("u1", "ws", "hub", RUN_A) })!;
    const interval = (query.options as { refetchInterval?: unknown }).refetchInterval as (query: unknown) => number | false;
    expect(typeof interval).toBe("function");
    expect(interval(query)).toBe(2000);
    expect(hubCalls).toHaveLength(1);
    hubBody = settled;
    await act(async () => {
      await client.refetchQueries({ queryKey: aiNativeKeys.research("u1", "ws", "hub", RUN_A) });
    });
    await waitFor(() => expect(result.current.hub.state === "ready" && result.current.hub.value.lifecycle?.phase).toBe("TERMINAL"));
    expect(hubCalls).toHaveLength(2);
    expect(interval(client.getQueryCache().find({ queryKey: aiNativeKeys.research("u1", "ws", "hub", RUN_A) })!)).toBe(false);
  });

  it("records the lane as one UI_SELECTION pin, historical by default", () => {
    expect(pinnedLane([])).toBe("HISTORICAL");
    expect(pinnedLane([{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }])).toBe("CURRENT_SOURCE");
    expect(pinnedLane([{ ref_kind: "UI_SELECTION", ref: "lane:SOMETHING" }])).toBe("HISTORICAL");
    expect(lanePatch([], "CURRENT_SOURCE")).toEqual({ pin: [{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }], unpin: [] });
    expect(lanePatch([{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }], "HISTORICAL")).toEqual({ pin: [], unpin: [{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }] });
    expect(lanePatch([], "HISTORICAL")).toBeNull();
  });

  it("cites a read C06 cell verbatim and blocks a cell that was not read", () => {
    const receipts = [toolCompletedWithReceipt(2, readReceipt())].reduce(applyActivityItem, EMPTY_PROJECTION).receipts;
    const present = { state: "PRESENT" as const, metric_id: "TRADE_COUNT", value_decimal: "0", unit: "COUNT", evidence_ref: `${RUN_A}@${REVISION}#HISTORICAL/metrics/TRADE_COUNT` };
    const base = { alphaId: ALPHA, runId: RUN_A, sessionId: SID, lane: "HISTORICAL" as const, assertion: "gate opened", method: "" };
    /* A cell that was not read cannot be cited, receipts or not. */
    expect(buildLesson({ ...base, cell: { label: "sharpe", c06: null }, receipts })).toEqual({ kind: "blocked", reason: UNSOURCED_BLOCKED });
    /* A read value still needs a receipt among the refs. */
    expect(buildLesson({ ...base, cell: { label: "TRADE_COUNT", c06: present }, receipts: [] })).toEqual({ kind: "blocked", reason: UNSOURCED_BLOCKED });
    expect(buildLesson({ ...base, cell: null, receipts: [] })).toEqual({ kind: "blocked", reason: LESSON_NO_RECEIPT });
    expect(buildLesson({ ...base, alphaId: null, cell: null, receipts })).toEqual({ kind: "blocked", reason: LESSON_NO_ALPHA });
    /* A published zero is a value; it stays the string the read published. */
    const built = buildLesson({ ...base, cell: { label: "TRADE_COUNT", c06: present }, receipts });
    expect(built.kind === "ok" && built.body.value).toEqual(present);
  });

  it("lets the browser's read upgrade readiness or name a 409 for its lane, never downgrade", () => {
    const pendingView = evidenceView([toolCompletedWithReceipt(2, readReceipt({ absence: { code: "PENDING_RUN_EVIDENCE", detail: "x" } }))].reduce(applyActivityItem, EMPTY_PROJECTION), RUN_A, "HISTORICAL");
    const rows = { state: "rows" as const, rows: [], revision: REVISION, code: null };
    expect(mergeReadiness(pendingView, { ...rows, readiness: "AVAILABLE" }).readiness).toBe("AVAILABLE");
    const availableView = evidenceView([toolCompletedWithReceipt(2, readReceipt())].reduce(applyActivityItem, EMPTY_PROJECTION), RUN_A, "HISTORICAL");
    expect(mergeReadiness(availableView, { ...rows, readiness: "PENDING", code: "PENDING_RUN_EVIDENCE" }).readiness).toBe("AVAILABLE");
    const notRead = evidenceView(EMPTY_PROJECTION, RUN_A, "CURRENT_SOURCE");
    expect(mergeReadiness(notRead, { state: "conflict", code: "RESEARCH_CURRENT_SOURCE_CONFLICT", laneState: "PENDING_RETENTION" })).toMatchObject({
      readiness: "UNAVAILABLE_IN_LANE",
      laneState: "PENDING_RETENTION",
    });
    expect(mergeReadiness(availableView, { state: "conflict", code: "X", laneState: "PENDING_RETENTION" }).readiness).toBe("AVAILABLE");
  });
});

/* ------------------------------------------------------- the five views */

describe("05 fixture views", () => {
  it("historical · sealed run, evidence pending: typed absences, CTA blocked with its reason", async () => {
    await openView("historical");
    expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull();
    for (const key of ["sharpe", "max_drawdown_fraction", "TRADE_COUNT"]) {
      expect(row(key).textContent).toBe("PENDING_RUN_EVIDENCE");
      expect(row(key).className).toContain("absent");
    }
    expect(within(readout()).getByText("PENDING · PENDING_RUN_EVIDENCE")).toBeTruthy();
    const cta = document.querySelector("[data-header-cta]") as HTMLElement;
    expect(within(cta).getByRole("button", { name: CTA_LABEL }).hasAttribute("disabled")).toBe(true);
    expect(within(cta).getByText(`${CTA_LABEL} · ${EVIDENCE_PENDING_REASON}`)).toBeTruthy();
    expect(screen.getByText("READY · read-only · evidence pending")).toBeTruthy();
    /* Window and protocol from the admitted requested spec (progressApi.requestedSpec + walkForwardOf). */
    expect(document.querySelector("[data-window-chip]")?.textContent).toBe("window: fixed · 2024-02-01T00:00:00Z → 2024-04-01T00:00:00Z exclusive");
    expect(row("protocol").textContent).toBe("fixed_windows");
    expect(document.querySelector("[data-receipt-card]")).not.toBeNull();
    const grid = document.querySelector("[data-results-grid]") as HTMLElement;
    for (const bad of ["0", "-", "N/A"]) expect(within(grid).queryByText(bad)).toBeNull();
    expect(screen.getByText(NEXT_LINE)).toBeTruthy();
    /* Context: the exposure ledger rows, read from GET sessions/{id}/exposures, never written here. */
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const ledger = await waitFor(() => {
      const element = document.querySelector("[data-exposure-rows]");
      if (!element) throw new Error("no ledger yet");
      return element as HTMLElement;
    });
    expect(within(ledger).getByText("EXPOSURE_REQUIRES_REVIEW")).toBeTruthy();
    expect(ledger.querySelector("[data-exposure-open]")?.getAttribute("href")).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(screen.getByText("1 delivered · 1 EXPOSURE_REQUIRES_REVIEW")).toBeTruthy();
    expect(calls.filter((call) => call.method !== "GET").map((call) => call.url)).toEqual([]);
  });

  it("available · C06 PRESENT verbatim with its evidence ref, the rest by ref, assessment beside its review status", async () => {
    await openView("available");
    /* C06 cells from the Evidence Hub read: value string, unit and evidence ref verbatim. */
    expect(row("TRADE_COUNT").textContent).toBe("PRESENT · 7 COUNT");
    expect(ref("TRADE_COUNT")).toBe(`${RUN_A}@${REVISION}#HISTORICAL/metrics/TRADE_COUNT`);
    expect(row("max_drawdown_fraction").textContent).toBe("PRESENT · 0.081 FRACTION");
    expect(ref("max_drawdown_fraction")).toBe(`${RUN_A}@${REVISION}#HISTORICAL/metrics/MAX_DRAWDOWN_FRACTION`);
    /* BUG-1: the value reads on one line; the ref sits on its own full-width line, whole in its title. */
    expect(row("sharpe").textContent).toBe("PRESENT · 1.23 RATIO");
    expect(ref("sharpe")).toBe(`${RUN_A}@${REVISION}#HISTORICAL/oos_performance/OOS_SHARPE`);
    expect(document.querySelector('[data-result-row="sharpe"] [data-result-ref]')?.getAttribute("title")).toBe(`${RUN_A}@${REVISION}#HISTORICAL/oos_performance/OOS_SHARPE`);
    expect((document.querySelector('[data-result-row="sharpe"] .k') as HTMLElement).getAttribute("style")).toBeNull();
    expect(row("TRADE_COUNT").getAttribute("title")).toContain("POSITION_REGIMES_INCLUDING_INITIAL_STATE_NOT_EXECUTIONS");
    expect(row("decay").textContent).toBe("NOT_PUBLISHED");
    expect(row("wfo_equity").textContent).toBe("series EQUITY_OOS · ≤ 192 · sampled · opens in Evidence Hub");
    expect(row("claim_family").textContent).toBe("NOT_ISSUED");
    expect(row("certification").textContent).toBe("NOT_ISSUED · P13_CERTIFICATE_NOT_ISSUED");
    /* S12-A3I (A3 §13.2, DX-436 (3)): a formatted reading by the published unit beside the exact value, and the exact value copies as served. */
    const display = (key: string) => document.querySelector(`[data-result-row="${key}"] [data-result-display]`)?.textContent ?? null;
    expect(display("max_drawdown_fraction")).toBe("reads +8.10%");
    expect(display("sharpe")).toBe("reads 1.230");
    expect(display("TRADE_COUNT")).toBeNull(); // the exact value already reads as the formatted one
    expect(display("decay")).toBeNull(); // an absence is never formatted
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "copy exact sharpe" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("1.23"));
    expect(document.querySelector('[data-result-row="sharpe"] [data-result-copy]')?.textContent).toBe("copied");
    expect(row("revision").textContent).toBe(REVISION);
    expect(screen.getByText("READY · read-only · evidence available")).toBeTruthy();
    expect(within(readout()).getByText(/TRADE_COUNT · regimes · PRESENT · 7 COUNT/)).toBeTruthy();
    const cta = document.querySelector("[data-header-cta]") as HTMLElement;
    expect(within(cta).getByRole("button", { name: CTA_LABEL }).hasAttribute("disabled")).toBe(false);
    const assessmentCard = document.querySelector('[data-record-kind="ASSESSMENT"]') as HTMLElement;
    expect(within(assessmentCard).getByText("INCONCLUSIVE")).toBeTruthy();
    expect(within(assessmentCard).getByText("review · PROPOSED")).toBeTruthy();
    expect(within(readout()).getByText("INSUFFICIENT_BINDING · one run bound")).toBeTruthy();
  });

  it("current-source · 409 with lane_state, QuantBT layer hidden, historical lane offered explicitly", async () => {
    await openView("current-source");
    const select = screen.getByRole("combobox", { name: "Evidence lane" }) as HTMLSelectElement;
    expect(select.value).toBe("CURRENT_SOURCE");
    expect(select.className).toContain("conflict");
    expect(within(select).getByText("lane: current-source · 409 conflict")).toBeTruthy();
    expect(row("status").textContent).toBe("409 RESEARCH_CURRENT_SOURCE_CONFLICT");
    expect(row("lane_state").textContent).toBe("PENDING_RETENTION");
    expect(row("hidden").textContent).toBe("not shown for this lane");
    expect(row("historical").textContent).toBe("readable");
    expect(document.querySelector('[data-result-row="sharpe"]')).toBeNull();
    expect(screen.getByText("QuantBT hidden · 409")).toBeTruthy();
    expect(screen.getByText("READY · lane not readable")).toBeTruthy();
    expect(within(readout()).getByRole("button", { name: "Read historical lane" })).toBeTruthy();
  });

  it("current-source · the reader's own 409 names the lane state even before any agent read of that lane", async () => {
    const fixture = readFixture("current-source");
    fixture.activity = fixture.activity.slice(0, 2);
    serve(fixture);
    renderAt(READ);
    await waitFor(() => expect(document.querySelector('[data-result-row="status"]')).not.toBeNull());
    expect(row("status").textContent).toBe("409 RESEARCH_CURRENT_SOURCE_CONFLICT");
    expect(row("lane_state").textContent).toBe("PENDING_RETENTION");
    expect(calls.some((call) => call.url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`))).toBe(true);
  });

  it("keeps NOT_IN_SESSION only while the evidence read is refused, typed with its reason", async () => {
    const fixture = readFixture("available");
    fixture.hub = { status: 503, body: { error: { code: "RESEARCH_EVIDENCE_UNAVAILABLE", message: "down" } } };
    serve(fixture);
    renderAt(READ);
    await waitFor(() => expect(row("sharpe").textContent).toBe(NOT_IN_SESSION_REFUSED));
    expect(row("sharpe").className).toContain("absent");
  });

  it("agent · live task: Stop offered, the agent's observation stays proposed, a cut ledger says so", async () => {
    await openView("agent");
    const observationCard = document.querySelector('[data-record-kind="OBSERVATION"]') as HTMLElement;
    expect(within(observationCard).getByText("proposed")).toBeTruthy();
    expect(within(observationCard).getByText("no value · assertion only").className).toContain("absent");
    /* D2 (spec 05 §8.3): the agent view reads evidence PENDING, from the receipts and the Hub alike. */
    expect(row("TRADE_COUNT").textContent).toBe("PENDING_RUN_EVIDENCE");
    expect(within(readout()).getByText("PENDING · PENDING_RUN_EVIDENCE")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(screen.getByRole("button", { name: "Stop agent" }).hasAttribute("disabled")).toBe(false);
    // S12-P4B: Pause / Steer / Resume are tasks.control (never NOT_BUILT); Branch opens 06 (enabled).
    expect(screen.getByRole("button", { name: "Pause" }).getAttribute("data-action-id")).toBe("tasks.control");
    expect(document.querySelectorAll('[data-reason-kind~="NOT_BUILT"]').length).toBe(0);
    expect(screen.getByRole("button", { name: "Branch" }).hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(await screen.findByText(/older rows not loaded/)).toBeTruthy();
  });

  it("recover · provider failed at review: evidence readable, Retry review disabled with its reason, decision proposed only", async () => {
    await openView("recover");
    /* The upgrade path: the receipt says pending, the reader's own Hub read publishes values; readiness goes up, never down. */
    expect(row("TRADE_COUNT").textContent).toBe("PRESENT · 7 COUNT");
    expect(within(readout()).getByText(`AVAILABLE · revision ${REVISION}`)).toBeTruthy();
    expect(row("decay").textContent).toBe(`NOT_APPLICABLE · ${FIXED_WINDOWS}`);
    expect(row("wfo_equity").textContent).toBe(`NOT_APPLICABLE · ${FIXED_WINDOWS}`);
    expect(within(readout()).getByText("NOT_REQUESTED · provider unavailable")).toBeTruthy();
    const retry = within(readout()).getByRole("button", { name: "Retry review" });
    expect(retry.hasAttribute("disabled")).toBe(true);
    expect(within(readout()).getByText(`Retry review · ${RETRY_REVIEW_REASON}`)).toBeTruthy();
    const decisionCard = document.querySelector('[data-record-kind="DECISION"]') as HTMLElement;
    expect(within(decisionCard).getByText("PROPOSED")).toBeTruthy();
    expect(within(decisionCard).getByText(/acceptance happens on 06 Next/)).toBeTruthy();
    expect(within(decisionCard).queryByRole("button")).toBeNull();
    expect(document.querySelector('[data-recover="failed"]')).not.toBeNull();
  });
});

/* --------------------------------------------------------------- actions */

describe("05 actions", () => {
  it("switches the lane with one context.update (UI_SELECTION pin), and back with the unpin", async () => {
    await openView("historical");
    fireEvent.change(screen.getByRole("combobox", { name: "Evidence lane" }), { target: { value: "CURRENT_SOURCE" } });
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    const patch = calls.find((call) => call.method === "PATCH") as Call;
    expect(patch.url).toBe(`/api/v1/quantbt/ai-native/sessions/${SID}/context`);
    expect(patch.body).toEqual({ expected_revision: 1, pin: [{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }] });
    cleanup();
    vi.unstubAllGlobals();

    await openView("current-source");
    fireEvent.click(within(readout()).getByRole("button", { name: "Read historical lane" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect((calls.find((call) => call.method === "PATCH") as Call).body).toEqual({
      expected_revision: 1,
      unpin: [{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }],
    });
  });

  it("blocks Save lesson inline when the cited cell was not read, and sends nothing", async () => {
    const fixture = readFixture("available");
    fixture.hub = { status: 503, body: { error: { code: "RESEARCH_EVIDENCE_UNAVAILABLE", message: "down" } } };
    serve(fixture);
    renderAt(READ);
    await waitFor(() => expect(row("sharpe").textContent).toBe(NOT_IN_SESSION_REFUSED));
    fireEvent.click(within(readout()).getByRole("button", { name: "Save lesson" }));
    const form = screen.getByRole("form", { name: "Save lesson" });
    fireEvent.change(within(form).getByLabelText("lesson"), { target: { value: "sharpe looked fine" } });
    fireEvent.change(within(form).getByLabelText("value"), { target: { value: "sharpe" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record observation" }));
    expect(await within(form).findByText(UNSOURCED_BLOCKED)).toBeTruthy();
    expect(calls.some((call) => call.url.endsWith("/observations"))).toBe(false);
  });

  it("sends Save lesson as POST observations: the cited cell's C06 value as read, the card's receipts as refs", async () => {
    await openView("available", (url, method) =>
      url.endsWith("/observations") && method === "POST" ? json(201, observation({ record_id: OBS_SAVED_ID })) : undefined,
    );
    await waitFor(() => expect(row("TRADE_COUNT").textContent).toMatch(/^PRESENT/));
    fireEvent.click(within(readout()).getByRole("button", { name: "Save lesson" }));
    const form = screen.getByRole("form", { name: "Save lesson" });
    fireEvent.change(within(form).getByLabelText("lesson"), { target: { value: "  gate opened a regime  " } });
    fireEvent.change(within(form).getByLabelText("value"), { target: { value: "TRADE_COUNT" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record observation" }));
    expect(await screen.findByText(`Lesson saved as ${OBS_SAVED_ID} · nothing on this screen is a verdict`)).toBeTruthy();
    const post = calls.find((call) => call.url.endsWith("/observations")) as Call;
    expect(post.method).toBe("POST");
    expect(post.body).toEqual({
      alpha_id: ALPHA,
      run_id: RUN_A,
      session_id: SID,
      assertion: "gate opened a regime",
      value: { state: "PRESENT", metric_id: "TRADE_COUNT", value_decimal: "7", unit: "COUNT", evidence_ref: `${RUN_A}@${REVISION}#HISTORICAL/metrics/TRADE_COUNT` },
      method: null,
      scope: { lane: "HISTORICAL", window: null, fold: null },
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN_A, lane: "HISTORICAL", revision: REVISION, etag: "\"ev-1\"" }, receipt_read_at_utc_ms: 1760000002000 }],
      idempotency_key: expect.any(String),
    });
  });

  it("opens the Evidence Hub and replay through the allowlisted resolver, header and card alike", async () => {
    await openView("available");
    const cta = document.querySelector("[data-header-cta]") as HTMLElement;
    fireEvent.click(within(cta).getByRole("button", { name: CTA_LABEL }));
    expect((await screen.findByTestId("run-screen")).textContent).toBe(`hub ${RUN_A}`);
    cleanup();
    vi.unstubAllGlobals();

    await openView("available");
    fireEvent.click(within(readout()).getByRole("button", { name: CTA_LABEL }));
    expect((await screen.findByTestId("run-screen")).textContent).toBe(`hub ${RUN_A}`);
    cleanup();
    vi.unstubAllGlobals();

    await openView("available");
    fireEvent.click(within(readout()).getByRole("button", { name: "Open replay" }));
    expect((await screen.findByTestId("run-screen")).textContent).toBe(`execute ${RUN_A}`);
  });

  it("draws every action of this wave that cannot run, disabled with its reason in text", async () => {
    await openView("historical");
    // S12-P4A (QF-05-05): with a run and an alpha pinned, Open in Compare opens the second-run picker (was disabled `${COMPARE_REASON}`).
    // A4-B (QA-04): only once the run's evidence is published; here it is pending, so Compare says so (s12P4a05 drives the enabled pick).
    expect(COMPARE_REASON.length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Open in Compare" }).hasAttribute("disabled")).toBe(true);
    expect(document.body.textContent).toContain(`Open in Compare · ${EVIDENCE_PENDING_REASON}`);
    // S11-A1 (sweep): Run with QuantBT opens 04 Verify on this session.
    expect(screen.getByRole("button", { name: "Run with QuantBT" }).getAttribute("data-open-focus")).toBe("ai_native_verify");
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const pop = document.querySelector("[data-actions-popover]") as HTMLElement;
    expect(within(pop).getByText(`Test this claim · ${PREPARE_REASON}`)).toBeTruthy();
    expect(within(pop).getByText("Send to full verification · evidence pending · the run has not published results")).toBeTruthy();
    expect(within(pop).getByRole("button", { name: "Save lesson" }).hasAttribute("disabled")).toBe(false);
  });

  it("refuses Save lesson without an alpha pin, with the reason on the card", async () => {
    const fixture = readFixture("historical");
    fixture.snapshot = { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } };
    serve(fixture);
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-readout-card]")).not.toBeNull());
    expect(within(readout()).getByText(`Save lesson · ${LESSON_NO_ALPHA}`)).toBeTruthy();
    expect(calls.some((call) => call.url.includes("/profiles/"))).toBe(false);
  });

  it("opens cold with a session picker and evidence UNBOUND, never the latest run", async () => {
    serve(readFixture("historical"));
    renderAt("/research/quantbt/ai-native/read-results");
    const picker = await waitFor(() => {
      const element = document.querySelector("[data-session-picker]");
      if (!element) throw new Error("no picker yet");
      return element as HTMLElement;
    });
    // S12-P4A (QF-05-22): the pick is a button through navigation.resolve (was a plain link to the same route).
    const pick = await within(picker).findByRole("button", { name: SID });
    expect(pick.getAttribute("title")).toContain(READ);
    expect(row("run").textContent).toBe(NO_RUN_REASON);
    expect(within(document.querySelector("[data-header-cta]") as HTMLElement).getByText(`${CTA_LABEL} · ${NO_RUN_REASON}`)).toBeTruthy();
    expect(calls.some((call) => call.url.includes("/snapshot"))).toBe(false);
    fireEvent.click(pick);
    await waitFor(() => expect(calls.some((call) => call.url.includes(`/sessions/${SID}/snapshot`))).toBe(true));
  });
});

/* --------------------------------------------------------- accessibility */

describe("05 accessibility", () => {
  it("opens Details as a modal dialog, focuses Close, closes on Esc and returns focus to the opener", async () => {
    await openView("available");
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const opener = screen.getByRole("button", { name: "Details ›" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Details" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Close" }));
    expect(within(dialog).getAllByText(/researchEvidenceHubGetV1 · /).length).toBeGreaterThan(0);
    expect(within(dialog).getByRole("button", { name: "open ›" })).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(dialog, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog", { name: "Details" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Details ›" }));
  });

  it("keeps Activity live, names its landmarks and the lane select", async () => {
    await openView("historical");
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "AI Native focus" })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Agent" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Chart and dock" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Evidence lane" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.querySelector('[data-activity-list][aria-live="polite"]')).not.toBeNull();
    const unnamed = screen.getAllByRole("button").filter((button) => (button.textContent ?? "").trim() === "" && !button.getAttribute("aria-label"));
    expect(unnamed).toEqual([]);
  });

  // S9-F12 (PV13 r1): 01 / 02 exist without a cold entry; truncated inspector values carry a title.
  // S11-A1 (sweep): every step links (01 / 02 / 05 have cold entries); with a session it opens that session (was: `opens from a session`).
  it("links every step to this session and titles the bar inspector values", async () => {
    await openView("historical");
    const steps = screen.getByRole("navigation", { name: "AI Native focus" });
    expect(steps.textContent).not.toMatch(/no screen yet|opens from a session/);
    expect(within(steps).getByTitle("02 Write Indicator · this session").getAttribute("href")).toMatch(/\/ai-native\/write\/ses_/);
    expect(screen.getByTitle("hover a bar · no bars read")).toBeTruthy();
  });

  it("uses no tab order, no scrolling focus and no raw colour in the 05 sources", () => {
    const root = join(process.cwd(), "src", "features", "ai-native");
    for (const file of ["screens/ReadResults.tsx", "screens/ReceiptCard.tsx", "screens/ProfileRecords.tsx", "shell/Drawer.tsx", "state/readResults.ts"]) {
      const text = readFileSync(join(root, file), "utf8");
      expect(text).not.toMatch(/tabindex|tabIndex|scrollIntoView|toFixed\(|\bIntl\.|toLocaleString|#[0-9a-fA-F]{3,8}\b/);
    }
  });
});

/* ---------------------------------------------------------- fixture ids */

/*
 * Copied from apps/control-api/src/ai-native/session.contract.ts:
 *  - `aiNativeId(prefix)` (line 23-25): `z.string().length(24).regex(^<prefix>_[a-z2-7]{20}$)`,
 *    used by the session/task/turn/attempt/event ids (lines 31-39) and by
 *    `AiNativeObservationIdSchema` … `AiNativeExposureIdSchema` (lines 1058-1062);
 *  - `AiNativeClientMessageIdSchema` / `AiNativeIdempotencyKeySchema` (lines 44-45);
 *  - S3: `AiNativeMarketBindingIdSchema` … `AiNativeReservationIdSchema` (lines 503-507), the
 *    same `^<prefix>_[a-z2-7]{20}$` grammar for `mkt`, `an`, `ana`, `art`, `rsv`.
 * If the contract changes, this copy must change with it.
 */
const ID = (prefix: string) => new RegExp(`^${prefix}_[a-z2-7]{20}$`);
const CLIENT_KEY = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/;
/* `AiNativeRefSchema` (session.contract.ts line 42): every pinned ref, including 02's `range:` UI selection. */
const REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

describe("05 fixture ids follow the contract grammar", () => {
  it("every id and key the five fixture sets carry is contract-valid", () => {
    const check = (prefix: string, value: string | null | undefined) => {
      if (value === null || value === undefined) return;
      expect(value, `${prefix} id`).toHaveLength(24);
      expect(value, `${prefix} id`).toMatch(ID(prefix));
    };
    for (const [prefix, value] of [["ses", SID], ["tsk", TID], ["trn", TRN], ["trn", AGENT_TRN], ["att", ATT], ["obs", OBS_ID], ["obs", OBS_SAVED_ID], ["asm", ASM_ID], ["dcn", DCN_ID], ["exp", EXP_ID], ["exp", EXP_CURRENT_ID]] as const) {
      check(prefix, value);
    }
    for (const view of ["historical", "available", "current-source", "agent", "recover"] as const) {
      const fixture = readFixture(view);
      check("ses", fixture.snapshot.session_id);
      for (const event of fixture.activity) {
        check("evt", event.event_id);
        check("ses", event.session_id);
        check("tsk", event.task_id);
        check("trn", event.turn_id);
        check("att", event.attempt_id);
        const payload = event.payload as { client_message_id?: string; turn_id?: string; task_id?: string };
        if (payload.client_message_id !== undefined) expect(payload.client_message_id).toMatch(CLIENT_KEY);
        check("trn", payload.turn_id);
        check("tsk", payload.task_id);
      }
      for (const record of fixture.profile.observations) {
        check("obs", record.record_id);
        check("ses", record.session_id);
      }
      for (const record of fixture.profile.assessments) {
        check("asm", record.record_id);
        record.observation_ids.forEach((id) => check("obs", id));
      }
      for (const record of fixture.profile.decisions) {
        check("dcn", record.record_id);
        record.assessment_ids.forEach((id) => check("asm", id));
        check("prv", record.profile_revision);
      }
      check("prv", fixture.profile.profile_revision);
      for (const row of fixture.exposures.items) {
        check("exp", row.exposure_id);
        check("ses", row.session_id);
        check("tsk", row.task_id);
        check("trn", row.turn_id);
      }
    }
  });

  /* S3-A1: the four screen 02 fixture sets, with the S3 prefixes (mkt, an, ana, art, rsv, int). */
  it("every id and key the four screen 02 fixture sets carry is contract-valid", () => {
    const check = (prefix: string, value: string | null | undefined) => {
      if (value === null || value === undefined) return;
      expect(value, `${prefix} id`).toMatch(ID(prefix));
    };
    for (const view of ["study", "ask-region", "agent", "recover"] as const) {
      const fixture = writeFixture(view);
      check("ses", fixture.snapshot.session_id);
      for (const pin of fixture.snapshot.context.pinned_refs) {
        if (pin.ref_kind === "MARKET") check("mkt", pin.ref);
        expect(pin.ref).toMatch(REF);
      }
      check("mkt", fixture.binding.binding_ref);
      check("mkt", fixture.bars.binding_ref);
      for (const event of fixture.activity) {
        check("evt", event.event_id);
        check("ses", event.session_id);
        check("tsk", event.task_id);
        check("trn", event.turn_id);
        check("att", event.attempt_id);
        const payload = event.payload as { client_message_id?: string; card?: { kind: string; analysis_id?: string; attempt_id?: string; binding_ref?: string | null }; interaction?: { interaction_id: string; task_id: string; turn_id: string } };
        if (payload.client_message_id !== undefined) expect(payload.client_message_id).toMatch(CLIENT_KEY);
        if (payload.card?.kind === "ANALYSIS_RECEIPT") {
          check("an", payload.card.analysis_id);
          check("ana", payload.card.attempt_id);
          check("mkt", payload.card.binding_ref);
        }
        if (payload.interaction) {
          check("int", payload.interaction.interaction_id);
          check("tsk", payload.interaction.task_id);
          check("trn", payload.interaction.turn_id);
        }
      }
      for (const analysis of fixture.analyses) {
        check("an", analysis.analysis_id);
        check("ses", analysis.session_id);
        check("tsk", analysis.task_id);
        check("mkt", analysis.spec.inputs.binding_ref);
        for (const attempt of analysis.attempts) {
          check("ana", attempt.attempt_id);
          check("rsv", attempt.reservation_ref);
        }
        for (const item of analysis.artifacts) {
          check("art", item.artifact_id);
          check("ana", item.attempt_id);
        }
        check("an", analysis.episode_set?.analysis_id);
      }
      for (const row of fixture.exposures.items) {
        check("exp", row.exposure_id);
        check("an", row.ref.analysis_id);
        check("mkt", row.ref.binding_ref);
      }
    }
    for (const [prefix, value] of [["an", AN_STUDY], ["an", AN_AGENT], ["an", AN_RESCOPED], ["an", AN_TIMEOUT], ["mkt", MKT], ["int", INT_APPROVAL], ["rsv", RSV_1]] as const) {
      check(prefix, value);
    }
  });
});

/* -------------------------------------------------------------- F-03 */

describe("05 browser-round fixes", () => {
  it("announces the new lane and its readiness in a status line once context.update resolved (409 included)", async () => {
    let patched = false;
    const after = readFixture("current-source");
    await openView("historical", (url, method) => {
      if (url.includes("/context") && method === "PATCH") patched = true;
      if (patched && url.includes("/snapshot")) return json(200, after.snapshot);
      if (patched && url.includes("/activity")) return json(200, activityPage(after.activity));
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(after.currentSource.status, after.currentSource.body);
      return undefined;
    });
    const status = document.querySelector("[data-lane-status]") as HTMLElement;
    expect(status.getAttribute("role")).toBe("status");
    expect(status.textContent).toBe("");
    fireEvent.change(screen.getByRole("combobox", { name: "Evidence lane" }), { target: { value: "CURRENT_SOURCE" } });
    await waitFor(() => expect(status.textContent).toBe("lane: current-source · UNAVAILABLE_IN_LANE · 409"));
  });

  it("draws 05's own dock tabs, with no Alpha Editor label in front of QuantBT Results", async () => {
    await openView("available");
    const dock = screen.getByRole("tablist", { name: "Dock" });
    expect(within(dock).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["QuantBT Results", "Source", "Plots", "Console"]);
    expect(screen.queryByText("Alpha Editor — Python")).toBeNull();
  });

  it("renders the composer chips as buttons that add the mention to the draft", async () => {
    await openView("available");
    const chip = screen.getByRole("button", { name: "@run" });
    expect(chip.getAttribute("type")).toBe("button");
    fireEvent.click(chip);
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("@run ");
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("lists binding and audit in Details from the session's own facts, verbatim or typed absence", async () => {
    await openView("recover");
    await waitFor(() => expect(row("TRADE_COUNT").textContent).toBe("PRESENT · 7 COUNT"));
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    await screen.findByText(/1 delivered/);
    fireEvent.click(screen.getByRole("button", { name: "Details ›" }));
    const dialog = screen.getByRole("dialog", { name: "Details" });
    const binding = within(dialog).getByRole("region", { name: "binding" });
    expect(within(binding).getByText(`ALPHA ${ALPHA}`)).toBeTruthy();
    expect(binding.querySelector('[data-binding-open="alpha"]')?.getAttribute("href")).toBe(`/research/quantbt/alphas/${ALPHA}/lineage`);
    expect(binding.querySelector('[data-binding-open="run"]')?.getAttribute("href")).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(within(binding).getByText("crypto-binance-1m · BTCUSDT · 1h")).toBeTruthy();
    expect(within(binding).getByText("2024-02-01T00:00:00Z → 2024-04-01T00:00:00Z exclusive · declared")).toBeTruthy();
    expect(within(binding).getByText("1 delivered · 0 EXPOSURE_REQUIRES_REVIEW")).toBeTruthy();
    const audit = within(dialog).getByRole("region", { name: "audit" });
    expect(within(audit).getByText("2 · tool research.read_evidence · SUCCEEDED · researchEvidenceHubGetV1")).toBeTruthy();
    expect(within(audit).getByText("no question or approval in this session").className).toContain("absent");
    expect(within(audit).getByText("no task state change in this session").className).toContain("absent");
    expect(within(audit).getByText(/^3 · .*turn not produced/)).toBeTruthy();
    expect(within(audit).getByText("model usage")).toBeTruthy();
  });
});

describe("S10-A1 · F5-20 / F13-03: the S2 readout chip, its receipt row and the typed review words", () => {
  it("reads `proposed` on the chip, the receipt source on its own row, and the typed words for a review state this client does not know", async () => {
    const fixture = readFixture("available");
    await openView("available", (url) =>
      url.includes("/snapshot") ? json(200, { ...fixture.snapshot, axes: { ...fixture.snapshot.axes, review: "MYSTERY" } }) : undefined,
    );
    const card = readout();
    expect(card.querySelector("[data-readout-proposed]")?.textContent).toBe("proposed");
    const rows = [...card.querySelectorAll(".an-kv")];
    const receiptRow = rows.find((element) => element.querySelector(".k")?.textContent === "receipt");
    expect(receiptRow?.querySelector(".v")?.textContent).not.toBe("no read yet");
    await waitFor(() => expect(card.textContent).toContain("unknown state · not supported by this client"));
    expect(card.textContent).not.toContain("MYSTERY");
  });
});

// S11-A1
/* ------------------------------------------------ S11-A1 · 05 sweep, F5-21, F5-22, C4 wiring */

describe("S11-A1 · 05 Read results", () => {
  it("F5-21: toolbar Replay and card Open replay are one behaviour: execute_replay of the pinned run, the same title words", async () => {
    await openView("available");
    const toolbar = document.querySelector('[data-replay="toolbar"]') as HTMLButtonElement;
    const card = document.querySelector('[data-replay="card"]') as HTMLButtonElement;
    expect(toolbar.getAttribute("title")).toBe(replayTitle(RUN_A));
    expect(card.getAttribute("title")).toMatch(/· modelled events · navigation\.resolve · execute_replay · the pinned run$/);
    fireEvent.click(toolbar);
    expect((await screen.findByTestId("run-screen")).textContent).toBe(`execute ${RUN_A}`);
  });

  it("sweep: Analyze this / Find counterexamples open 02 Write, Keep this opens 06 Next, Compare says its precondition; no wave word on any row", async () => {
    await openView("historical");
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const pop = document.querySelector("[data-actions-popover]") as HTMLElement;
    expect(within(pop).getByRole("button", { name: "Analyze this" }).getAttribute("data-open-focus")).toBe("ai_native_write");
    expect(within(pop).getByRole("button", { name: "Find counterexamples" }).getAttribute("data-open-focus")).toBe("ai_native_write");
    expect(within(pop).getByRole("button", { name: "Keep this, try another direction" }).getAttribute("data-open-focus")).toBe("ai_native_next");
    expect(within(pop).getByText(`Compare with baseline · ${COMPARE_BASELINE_REASON}`)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/NOT_AVAILABLE_IN_WAVE|this wave|in this phase/);
    fireEvent.click(within(pop).getByRole("button", { name: "Keep this, try another direction" }));
    await waitFor(() => expect(document.querySelector("[data-screen]")?.getAttribute("data-screen")).toBe("06 Next Version"));
  });

  it("sweep: Indicators opens `Indicators, helpers and alphas` with the session's pins and BR-51 helpers; Esc closes it", async () => {
    await openView("historical");
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const dialog = screen.getByRole("dialog", { name: LIBRARY_DIALOG });
    expect(dialog.textContent).toContain(`run · ${RUN_A}`);
    expect(dialog.querySelector("[data-library-helpers]")?.textContent).toContain("NOT_COMPUTED");
    expect(within(dialog).getByRole("button", { name: "Open 02 Write" }).getAttribute("data-open-focus")).toBe("ai_native_write");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: LIBRARY_DIALOG })).toBeNull();
  });

  it("F5-22: a pinned market context draws the chart; Plots lists its layers; Source reads the run's Hub core; Expand shows the same rows", async () => {
    const fixture = readFixture("available");
    const withMarket = { ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [...fixture.snapshot.context.pinned_refs, { ref_kind: "MARKET" as const, ref: MKT }] } } };
    serve(withMarket, (url) => {
      if (url.includes(`/market-context/${MKT}/bars`)) return json(200, barsPage());
      if (url.includes(`/market-context/${MKT}`)) return json(200, marketBinding());
      return undefined;
    });
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-read-chart]")).not.toBeNull());
    expect(document.querySelector("[data-chart-bound]")?.textContent).toMatch(/^BTCUSDT 1h · \d+ bars · fixture$/);
    fireEvent.click(screen.getByRole("tab", { name: "Plots" }));
    const plots = document.querySelector('[data-surface="plots"]') as HTMLElement;
    expect(plots.textContent).toContain("BTCUSDT 1h candles · fixture");
    expect(plots.textContent).toContain(`${RUN_A} · historical lane`);
    expect(plots.textContent).toContain("NOT_COMPUTED");
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    const source = document.querySelector('[data-surface="source"]') as HTMLElement;
    expect(source.textContent).toContain("BR-11");
    for (const value of ["0", "-", "N/A"]) expect([...source.querySelectorAll(".an-kv .v")].map((node) => node.textContent)).not.toContain(value);
    fireEvent.click(screen.getByRole("tab", { name: "QuantBT Results" }));
    fireEvent.click(document.querySelector("[data-expand-table]") as HTMLButtonElement);
    const table = screen.getByRole("dialog", { name: "Results table" });
    expect(table.querySelectorAll("[data-results-table-row]").length).toBe(document.querySelectorAll("[data-results-grid] [data-result-row]").length);
  });

  it("F5-22: no market pin keeps the typed chart absence and draws no chart", async () => {
    await openView("historical");
    expect(document.querySelector("[data-read-chart]")).toBeNull();
    expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart UNBOUND · no bars read");
    expect(readPlotRows({ binding: null, bindingRef: null, runId: null, lane: "HISTORICAL", conflict: false }).map((row) => row.absent)).toEqual([true, true, true]);
  });

  /* S12-P29 (F35): an open read holds the chart's place and says it is reading; it never reads as a gap, or as "no run". */
  describe("loading is not empty", () => {
    const withMarket = () => {
      const fixture = readFixture("historical");
      return { ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [...fixture.snapshot.context.pinned_refs, { ref_kind: "MARKET" as const, ref: MKT }] } } };
    };
    const pending = () => new Promise<Response>(() => undefined);

    it("while the bars are read the chart's place is held and says so; the empty page is a different sentence", async () => {
      serve(withMarket(), (url) => (url.includes(`/market-context/${MKT}/bars`) ? undefined : url.includes(`/market-context/${MKT}`) ? json(200, marketBinding()) : undefined));
      const stubbed = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (url.includes(`/market-context/${MKT}/bars`) ? pending() : stubbed(url, init)));
      renderAt(READ);
      await waitFor(() => expect(document.querySelector("[data-read-chart-loading]")?.textContent).toBe("reading bars…"));
      const slot = document.querySelector("[data-read-chart-loading]") as HTMLElement;
      expect(slot.className).toContain("an-chart");
      expect(slot.getAttribute("aria-busy")).toBe("true");
      expect(document.querySelector("[data-read-chart]")).toBeNull();
      expect(document.body.textContent).not.toContain("nothing to draw");
      cleanup();

      serve(withMarket(), (url) => {
        if (url.includes(`/market-context/${MKT}/bars`)) return json(200, barsPage({ bars: [] }));
        if (url.includes(`/market-context/${MKT}`)) return json(200, marketBinding());
        return undefined;
      });
      renderAt(READ);
      await waitFor(() => expect(document.querySelector("[data-read-chart]")?.textContent).toContain("nothing to draw · no bars or points in this scene"));
      expect(document.querySelector("[data-read-chart-loading]")).toBeNull();
      expect(document.querySelector("[data-chart-bound]")?.textContent).toMatch(/· 0 bars ·/);
    });

    it("while the market context itself is read the slot names that read", async () => {
      serve(withMarket());
      const stubbed = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (url.includes(`/market-context/${MKT}`) ? pending() : stubbed(url, init)));
      renderAt(READ);
      await waitFor(() => expect(document.querySelector("[data-read-chart-loading]")?.textContent).toBe("reading the market context…"));
    });

    it("a refused read leaves no reading slot behind", async () => {
      serve(withMarket(), (url) => (url.includes(`/market-context/${MKT}`) ? json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" } }) : undefined));
      renderAt(READ);
      await waitFor(() => expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart · market context not readable"));
      expect(document.querySelector("[data-read-chart-loading]")).toBeNull();
    });

    it("while the session is read nothing says UNBOUND or no run: those are answers the snapshot has not given", async () => {
      serve(withMarket());
      const stubbed = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (url.includes("/snapshot") ? pending() : stubbed(url, init)));
      renderAt(READ);
      await waitFor(() => expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart · reading the session…"));
      expect(document.querySelector("[data-read-chart-loading]")?.textContent).toBe("reading the session…");
      expect(document.querySelector("[data-run-line]")?.textContent).toBe("reading the session…");
      expect(document.querySelector('[data-result-row="run"] .v')?.textContent).toBe("reading the session…");
      expect(document.querySelector("[data-window-chip]")?.textContent).toBe("window: reading the session…");
      expect(document.querySelector("[data-window-band]")?.textContent).toContain("reading the session…");
      expect(document.querySelector("[data-chart-status]")?.textContent).not.toContain("UNBOUND");
      expect(document.querySelector("[data-results-panel]")?.textContent).not.toContain("UNBOUND");
      expect(document.querySelector(".an-identity-rest")?.textContent).toBe("");
    });

    it("S12-P29: the left rail, Context and the dock wait for the session too; with the snapshot in, their absences come back", async () => {
      const fixture = readFixture("historical");
      serve({ ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [] } } });
      const stubbed = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (url.includes("/snapshot")) await held;
        return stubbed(url, init);
      });
      renderAt(READ);
      await waitFor(() => expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart · reading the session…"));
      const rail = () => document.querySelector(".an-left")?.textContent ?? "";
      const tabText = (name: string, selector: string) => {
        fireEvent.click(screen.getByRole("tab", { name }));
        return document.querySelector(selector)?.textContent ?? "";
      };
      expect(rail()).toContain("reading the session…");
      expect(rail()).not.toContain("UNBOUND");
      expect(tabText("Context", "[data-context-panel]")).toContain("reading the session…");
      expect(document.querySelector("[data-context-panel]")?.textContent).not.toContain("UNBOUND");
      expect(document.querySelector("[data-context-panel]")?.textContent).not.toContain("no alpha pinned");
      expect(tabText("Console", "[data-console]")).toContain("reading the session…");
      expect(document.querySelector("[data-console]")?.textContent).not.toContain("UNBOUND");
      expect(tabText("Plots", "[data-surface='plots']")).toContain("reading the session…");
      expect(document.querySelector("[data-surface='plots']")?.textContent).not.toContain("UNBOUND");
      expect(tabText("Source", "[data-surface='source']")).toContain("reading the session…");
      expect(document.querySelector("[data-surface='source']")?.textContent).not.toContain("no run selected");
      /* The whole page, tooltips included, and the two drawers: the header promises nothing says it before the snapshot answers. */
      const absences = () => document.body.innerHTML.match(/[^<>"]*(UNBOUND|no run selected|no run pinned|no alpha pinned)[^<>"]*/g) ?? [];
      for (const tab of ["Activity", "Context", "Conversation"]) {
        fireEvent.click(screen.getByRole("tab", { name: tab }));
        expect(absences(), tab).toEqual([]);
      }
      fireEvent.click(screen.getByRole("tab", { name: "Plots" }));
      expect(absences()).toEqual([]);
      fireEvent.click(screen.getByRole("tab", { name: "Context" }));
      fireEvent.click(screen.getByRole("button", { name: "Details ›" }));
      expect(screen.getByRole("dialog", { name: "Details" }).textContent).toContain("Details · reading the session…");
      expect(absences()).toEqual([]);
      fireEvent.keyDown(screen.getByRole("dialog", { name: "Details" }), { key: "Escape" });

      release();
      await waitFor(() => expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart UNBOUND"));
      expect(rail()).toContain("UNBOUND");
      expect(tabText("Console", "[data-console]")).toContain("UNBOUND");
    });

    it("a session that cannot be read says that, not UNBOUND and not reading", async () => {
      serve(withMarket(), (url) => (url.includes("/snapshot") ? json(503, { error: { code: "AI_NATIVE_UNAVAILABLE", message: "down" } }) : undefined));
      renderAt(READ);
      await waitFor(() => expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart · session not readable"));
      expect(document.querySelector("[data-read-chart-loading]")).toBeNull();
      expect(document.querySelector("[data-run-line]")?.textContent).toBe("session not readable");
      expect(document.querySelector('[data-result-row="run"] .v')?.textContent).toBe("session not readable");
    });
  });

  it("S12-P19 D2: a DATASET binding has no bars to read: the chip says metadata only, never a read in flight", async () => {
    const fixture = readFixture("historical");
    const withMarket = { ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [...fixture.snapshot.context.pinned_refs, { ref_kind: "MARKET" as const, ref: MKT }] } } };
    serve(withMarket, (url) => (url.includes(`/market-context/${MKT}`) ? json(200, marketBinding({ source_kind: "DATASET", dataset_id: "crypto-binance-1m" })) : undefined));
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart · dataset metadata only · bars are not read here"));
    expect(document.querySelector("[data-chart-status]")?.textContent).not.toContain("reading bars");
    expect(document.querySelector("[data-read-chart]")).toBeNull();
  });

  it("C4 BR-34: with a selected lane from the server the lane switch sends `{ lane }`, never a pin edit", async () => {
    const fixture = readFixture("available");
    const selected = { ...fixture, snapshot: { ...fixture.snapshot, selected: { ...fixture.snapshot.selected, run_ref: RUN_A, lane: "HISTORICAL" as const, revision: REVISION } } };
    serve(selected);
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-readout-card]")).not.toBeNull());
    fireEvent.change(screen.getByRole("combobox", { name: "Evidence lane" }), { target: { value: "CURRENT_SOURCE" } });
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH" && call.url.endsWith("/context"))).toBe(true));
    const patch = calls.find((call) => call.method === "PATCH" && call.url.endsWith("/context"))!.body as Record<string, unknown>;
    expect(patch.lane).toBe("CURRENT_SOURCE");
    expect(patch.pin).toBeUndefined();
  });
});
// end S11-A1
