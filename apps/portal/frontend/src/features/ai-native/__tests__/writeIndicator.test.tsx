/**
 * S3-A1 · screen 02 Write indicator, Path B: the four fixture views of spec
 * 02 §8.3 (`study`, `ask-region`, `agent`, `recover`) as server payloads, the
 * cold entry and its disabled Path A controls (DX-99), the data resolver and
 * the MARKET pin, `Ask this range` as a `context.update` with stable UTC refs,
 * `Analyze this` (202 QUEUED never shown running, 503 resource, 409
 * allowance), the approval card, Rerun, Next page, Find counterexamples,
 * Test this claim, Save lesson, the poll loop, and the analysis flag off.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatasetRouteMemory } from "../../../research/datasetClient";
import { AiNativeModule } from "../AiNativeModule";
import { ANALYSIS_COPY } from "../api/aiNativeRefusal";
import { aiNativeKeys, belongsToScope } from "../api/queryKeys";
import type { AiNativeEvent } from "../api/types";
import { applyActivityItem, EMPTY_PROJECTION } from "../state/conversation";
import {
  attemptChips,
  buildSpec,
  EMPTY_FORM,
  forwardText,
  isActive,
  marketPinPatch,
  negatePredicate,
  NO_CURSOR,
  pinnedRangeOf,
  CODE_RENDERED_ABSENT,
  ENFORCEMENT_IN_PROCESS,
  ENFORCEMENT_NOT_REPORTED,
  ENFORCEMENT_NOT_TERMINAL,
  enforcementOf,
  PLOT_FIXTURE_CAPTION,
  PLOT_GAP_TEXT,
  PLOT_SHOW_PLOT,
  PLOT_SHOW_TABLE,
  plotOf,
  plotRuns,
  pollDelay,
  rangePinPatch,
  rangeRef,
  rangeText,
  SYNTHETIC_NOT_SHOWN,
  TIMED_OUT_CHIP,
  TRUNCATED_CHIP,
} from "../state/writeIndicator";
import {
  ALPHA,
  analysisDoc,
  analysisList,
  analysisReceipt,
  AN_AGENT,
  AN_RESCOPED,
  AN_STUDY,
  AN_TIMEOUT,
  ANA,
  ANCHOR,
  approvalInteraction,
  artifact,
  ASKED,
  ASKED_REF,
  attempt,
  HOUR,
  INT_APPROVAL,
  json,
  listPage,
  marketBinding,
  MKT,
  OBS_SAVED_ID,
  observation,
  agentAnalysis,
  ART,
  meanPath,
  meanPathPlot,
  notPersisted,
  rescopedAnalysis,
  ROWS_CURSOR,
  session,
  SID,
  timedOutAnalysis,
  toolCompletedWithAnalysis,
  writeFixture,
  type WriteFixture,
  type WriteView,
  holdSnapshotReads,
  turnReceipt,
} from "./fixtures";
import { SEND_WAIT_REASON } from "../state/ConversationStore";
import { affordance, attempt as s11Attempt, DFT, draftDoc, draftRevision, previewList } from "./fixtures"; // S11-B1
import { coldEntryDoc } from "./s11B1Fixtures"; // S11-B1
import type { ActionAffordance, AiNativeAnalysis } from "../api/types"; // S11-K4
import { COUNTER_CARD_NOT_OFFERED } from "../screens/AnalysisCard"; // S11-K4

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

const API = "/api/v1/quantbt/ai-native";
const CATALOG = { schema_version: "research.dataset-catalog.v1", coverage_rule: "month partitions", datasets: [] };

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

type Override = (url: string, method: string, body: unknown) => Response | undefined;

function serve(fixture: WriteFixture | null, extra?: Override) {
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
      if (fixture) {
        if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, fixture.bars, { ETag: fixture.bars.etag });
        if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, fixture.binding);
        if (url.startsWith(`${API}/analyses?`)) return json(200, analysisList(fixture.analyses));
        const doc = fixture.analyses.find((item) => url.startsWith(`${API}/analyses/${item.analysis_id}`));
        if (doc && method === "GET" && !url.includes("/rows")) return json(200, doc, { ETag: doc.etag });
        if (url.includes("/exposures")) return json(200, fixture.exposures);
        if (url.includes("/snapshot")) return json(200, fixture.snapshot);
        if (url.includes("/activity")) return json(200, activityPage(fixture.activity));
      }
      if (url.includes("/context") && method === "PATCH") {
        return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: fixture?.snapshot.context.manifest, pinned_refs: [] });
      }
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
          <Route path="/research/quantbt/alpha-import" element={<div data-testid="alpha-import">alpha import</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const WRITE = `/research/quantbt/ai-native/write/${SID}`;

async function openView(view: WriteView, extra?: Override) {
  serve(writeFixture(view), extra);
  const utils = renderAt(WRITE);
  await waitFor(() => expect(document.querySelector("[data-market-pane]")).not.toBeNull());
  return utils;
}

function card(id: string): HTMLElement {
  const element = document.querySelector(`[data-analysis-card="${id}"]`);
  if (!element) throw new Error(`no analysis card ${id}`);
  return element as HTMLElement;
}

async function cardReady(id: string): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-analysis-card="${id}"] [data-status-chip]`)).not.toBeNull());
  return card(id);
}

function rowOf(scope: HTMLElement, key: string): string {
  const row = within(scope).getByText(key, { selector: ".k" }).parentElement as HTMLElement;
  return (row.querySelector(".v") as HTMLElement).textContent ?? "";
}

function posts(fragment: string): Call[] {
  return calls.filter((call) => call.method !== "GET" && call.url.includes(fragment));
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

/* ------------------------------------------------------------ pure parts */

describe("02 selectors", () => {
  it("round-trips the asked range as a stable UTC ref on the binding and drops a range of another binding", () => {
    const ref = rangeRef(MKT, ASKED);
    expect(ref).toEqual({ ref_kind: "UI_SELECTION", ref: ASKED_REF });
    expect(pinnedRangeOf([ref], MKT)).toEqual(ASKED);
    expect(pinnedRangeOf([ref], `mkt_${"b".repeat(20)}`)).toBeNull();
    expect(rangeText(ASKED)).toBe("[2024-02-01T02:00Z, 2024-02-01T06:00Z)");
    expect(rangePinPatch([ref], null)).toEqual({ pin: [], unpin: [ref] });
    expect(rangePinPatch([ref], ref)).toBeNull();
    expect(marketPinPatch([{ ref_kind: "MARKET", ref: "mkt_old" }, ref], MKT)).toEqual({ pin: [{ ref_kind: "MARKET", ref: MKT }], unpin: [{ ref_kind: "MARKET", ref: "mkt_old" }, ref] });
  });

  it("backs the poll off 1 s → 5 s and stops once the newest attempt is terminal", () => {
    expect([0, 1, 2, 3, 4, 9].map(pollDelay)).toEqual([1000, 2000, 4000, 5000, 5000, 5000]);
    expect(isActive(analysisDoc({ status: "QUEUED", attempts: [attempt({ status: "QUEUED" })] }))).toBe(true);
    expect(isActive(analysisDoc({ attempts: [attempt({ status: "RUNNING" })] }))).toBe(true);
    expect(isActive(analysisDoc())).toBe(false);
    /* A rerun: the newest attempt decides, not the analysis's older status. */
    expect(isActive(analysisDoc({ status: "SUCCEEDED", attempts: [attempt(), attempt({ attempt_id: ANA(2), ordinal: 2, status: "QUEUED" })] }))).toBe(true);
  });

  it("keeps timed out and truncated apart and names a queue position", () => {
    expect(attemptChips(timedOutAnalysis()).map((chip) => chip.label)).toEqual([TIMED_OUT_CHIP]);
    expect(attemptChips(rescopedAnalysis()).map((chip) => chip.label)).toEqual([TRUNCATED_CHIP]);
    expect(attemptChips(analysisDoc({ status: "QUEUED", attempts: [attempt({ status: "QUEUED", queue_position: 2 })] })).map((chip) => chip.label)).toEqual(["queued · position 2"]);
    expect(attemptChips(analysisDoc())).toEqual([]);
  });

  it("negates a predicate for counterexamples, never inventing one for ==", () => {
    expect(negatePredicate({ feature: "range_ratio", op: ">=", value: "0.015" })).toEqual({ feature: "range_ratio", op: "<", value: "0.015" });
    expect(negatePredicate({ feature: "range_ratio", op: "==", value: "0" })).toBeNull();
  });

  it("never prints 0 for a missing forward return", () => {
    expect(forwardText({ forward_return: null, label_available: false }, "forward_return", "FIXTURE")).toEqual({ text: SYNTHETIC_NOT_SHOWN, absent: true });
    expect(forwardText({ forward_return: null, label_available: false }, "forward_return", "REAL")).toEqual({ text: "label not available", absent: true });
    expect(forwardText({ forward_return: "0", label_available: true }, "forward_return", "REAL")).toEqual({ text: "0", absent: false });
  });

  /* S3-A1-F1: PLOT_SPEC → sibling data artifact (same attempt, artifact_key === data_ref). */
  it("resolves the worker's PLOT_SPEC against mean_path: texts verbatim, null y a gap, rule at 0", () => {
    const plot = plotOf(meanPathPlot(ANA(7), ART(17)), [meanPath(ANA(7), ART(27))]);
    expect(plot.kind).toBe("drawable");
    if (plot.kind !== "drawable") return;
    expect(plot.points.map((point) => point.xText)).toEqual(["-3", "-2", "-1", "0", "1", "2", "3", "4"]);
    expect(plot.points.map((point) => point.yText)).toEqual(["-0.0021", PLOT_GAP_TEXT, "-0.0008", "0", PLOT_GAP_TEXT, PLOT_GAP_TEXT, PLOT_GAP_TEXT, PLOT_GAP_TEXT]);
    /* A null y is a gap, never 0; the anchor's own "0" stays a value. */
    expect(plot.points.map((point) => point.y)).toEqual([-0.0021, null, -0.0008, 0, null, null, null, null]);
    expect(plot.ruleX).toBe(0);
    expect(plot.gaps).toBe(5);
    expect(plot.alt).toBe("Mean close path around matched events · mean close / event close - 1 over bars from event · 8 points · 5 gaps · rule at k 0 · data mean_path");
    /* Runs split at every gap: [-3] alone, then [-1, 0]; never bridged across k −2. */
    expect(plotRuns(plot.points).map((run) => run.map((point) => point.xText))).toEqual([["-3"], ["-1", "0"]]);
  });

  it("types every plot refusal: spec not persisted, data missing / not persisted / not inline, field absent, unreadable row", () => {
    const spec = meanPathPlot(ANA(7), ART(17));
    expect(plotOf(notPersisted(spec, "PLOT_SPEC_INVALID"), [])).toEqual({ kind: "spec-not-persisted", reason: "PLOT_SPEC_INVALID" });
    expect(plotOf(spec, [])).toMatchObject({ kind: "data-not-persisted", reason: "no artifact mean_path in this attempt" });
    /* Another attempt's mean_path is never borrowed. */
    expect(plotOf(spec, [meanPath(ANA(8), ART(28))])).toMatchObject({ kind: "data-not-persisted", reason: "no artifact mean_path in this attempt" });
    expect(plotOf(spec, [notPersisted(meanPath(ANA(7), ART(27)), "TIMED_OUT_BEFORE_WRITE")])).toMatchObject({ kind: "data-not-persisted", reason: "TIMED_OUT_BEFORE_WRITE" });
    expect(plotOf(spec, [meanPath(ANA(7), ART(27), { inline_rows: null, next_cursor: "rows_cursor_9" })]).kind).toBe("data-not-inline");
    expect(plotOf(spec, [meanPath(ANA(7), ART(27), { columns: ["k", "side", "n"] })])).toMatchObject({ kind: "field-absent", missing: ["mean_rel_close"] });
    expect(plotOf(meanPathPlot(ANA(7), ART(17), { inline_rows: [{ bucket: "0.4", count: 3 }] }), []).kind).toBe("spec-unreadable");
  });

  /* S3-A1-F1: attempt.enforcement verbatim, or why there is none. */
  it("lists enforcement verbatim in server order and says why it is absent", () => {
    const filled = enforcementOf(agentAnalysis().attempts[0]);
    expect(filled).toEqual({
      kind: "rows",
      rows: [
        { key: "rlimit_as", state: "ENFORCED", tone: "green" },
        { key: "rlimit_cpu", state: "ENFORCED", tone: "green" },
        { key: "wall_alarm", state: "ENFORCED", tone: "green" },
        { key: "rlimit_core", state: "BEST_EFFORT", tone: "gold" },
        { key: "network", state: "NOT_ENFORCED", tone: "red" },
        { key: "container", state: "NOT_APPLICABLE", tone: "grey" },
      ],
    });
    expect(enforcementOf(rescopedAnalysis().attempts[0])).toEqual({ kind: "absent", reason: ENFORCEMENT_NOT_REPORTED });
    expect(enforcementOf(attempt())).toEqual({ kind: "absent", reason: ENFORCEMENT_IN_PROCESS });
    expect(enforcementOf(attempt({ runner: "WORKER", status: "RUNNING", enforcement: null }))).toEqual({ kind: "absent", reason: ENFORCEMENT_NOT_TERMINAL });
    expect(enforcementOf(attempt({ runner: "WORKER", enforcement: {} }))).toEqual({ kind: "absent", reason: ENFORCEMENT_NOT_REPORTED });
  });

  it("builds a declared spec on the asked range, decimals untouched, and blocks what is missing", () => {
    const binding = marketBinding();
    const ok = buildSpec({ ...EMPTY_FORM, question: "wide bars", value: "0.0150", horizon: "3" }, binding, ASKED);
    expect(ok.kind).toBe("ok");
    if (ok.kind === "ok") {
      expect(ok.spec.inputs).toMatchObject({ binding_ref: MKT, cursor_from: `t:${ASKED.start_inclusive_utc_ms}`, max_bars: 4 });
      expect(ok.spec.kind === "EPISODES" && ok.spec.parameters.predicate.value).toBe("0.0150");
      expect(ok.spec.budget).toEqual({ cpu_ms: 30000, wall_ms: 60000, memory_bytes: 536870912, output_bytes: 16777216 });
    }
    expect(buildSpec({ ...EMPTY_FORM, question: "" }, binding, null)).toEqual({ kind: "blocked", reason: "write the question first" });
    expect(buildSpec({ ...EMPTY_FORM, question: "q", value: "abc" }, binding, null)).toEqual({ kind: "blocked", reason: "the threshold is not a decimal number" });
    expect(buildSpec({ ...EMPTY_FORM, question: "q", value: "1" }, null, null)).toEqual({ kind: "blocked", reason: "no market context · resolve data first" });
    /* FORMULA needs no data (02-A04). */
    const onDataset = buildSpec({ ...EMPTY_FORM, question: "q", kind: "FORMULA", expression: "sqrt(2)" }, { ...binding, source_kind: "DATASET" } as typeof binding, ASKED);
    expect(onDataset.kind === "ok" && onDataset.spec.inputs).toMatchObject({ binding_ref: null, cursor_from: null, max_bars: null });
    expect(onDataset.kind === "ok" && onDataset.spec.cutoff_utc_ms).toBeNull();
    const formula = buildSpec({ ...EMPTY_FORM, question: "q", kind: "FORMULA", expression: "1 + 2" }, null, null);
    expect(formula.kind === "ok" && formula.spec.inputs.binding_ref).toBeNull();
  });

  it("folds an analysis receipt once per tool call and keeps it apart from read receipts", () => {
    const state = [toolCompletedWithAnalysis(2, analysisReceipt(), "tc_a"), toolCompletedWithAnalysis(3, analysisReceipt(), "tc_a")].reduce(applyActivityItem, EMPTY_PROJECTION);
    expect(state.analysisReceipts.map((entry) => entry.toolCallId)).toEqual(["tc_a"]);
    expect(state.receipts).toEqual([]);
  });
});

/* ----------------------------------------------------------- the views */

describe("02 study (cold entry, source UNBOUND, E1 analysis)", () => {
  /* S4-A1: Path A's cold-entry controls are enabled in S4 (drafts.create / authoring sources); see writeIndicatorPathA.test.tsx. */
  it("draws the cold-entry panel: create follows the server's drafts.create row (absent → disabled with its reason), pick enabled", async () => {
    await openView("study");
    const cold = document.querySelector("[data-cold-entry]") as HTMLElement;
    expect(within(cold).getByText("source UNBOUND · no source pinned · chat and analysis work without one")).toBeTruthy();
    // S12-P4A: the study snapshot publishes no drafts.create row, so Blank study / Start from template are disabled with the typed NOT_ENABLED reason (s12P4a02 covers the enabled row).
    for (const label of ["Blank study", "Start from template"]) {
      expect((within(cold).getByRole("button", { name: label }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(within(cold).getByText(/Blank study · Start from template · drafts\.create not offered here/)).toBeTruthy();
    expect((within(cold).getByRole("button", { name: "Pick a source" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(cold).queryByText(/NOT_AVAILABLE_IN_WAVE/)).toBeNull();
    expect(within(cold).getByText("an E1 analysis needs data only · no alpha, no registry entry, no signal_notional")).toBeTruthy();
    expect(within(cold).getByText("nothing is written until you pick or create a source")).toBeTruthy();
    expect(screen.getByText("source UNBOUND · no draft")).toBeTruthy();
    /* Header CTA: disabled with its inline reason. */
    expect(within(document.querySelector("[data-header-cta]") as HTMLElement).getByText("nothing to apply · analysis only")).toBeTruthy(); // S4-A1 F-05a #6b: spec text, no label prefix
  });

  it("renders the bars with the FIXTURE badge, the gap listed and the analysis card rows verbatim", async () => {
    await openView("study");
    expect(screen.getAllByText("FIXTURE BARS · synthetic").length).toBeGreaterThan(0);
    expect(document.querySelectorAll("[data-candle]").length).toBe(21); // S4-A1: drawn through the A3 ChartAdapter
    expect(document.querySelectorAll("[data-gap]").length).toBe(1);
    const scope = await cardReady(AN_STUDY);
    expect(within(scope).getByText("SUCCEEDED")).toBeTruthy();
    expect(rowOf(scope, "episodes")).toBe("matched 3 · candidate 21 · eligible 2 · labeled 0 · censored 0 · overlap dropped 1");
    expect(rowOf(scope, "estimate")).toBe("cpu_ms 2000 · wall_ms 4000 · memory_bytes 134217728 · output_bytes 262144 · bars 21 · before run");
    expect(rowOf(scope, "usage")).toBe(`cpu_ms 200 · elapsed_ms 300 · rss_peak_bytes 39845888 · receipt ${AN_STUDY}`);
    expect(rowOf(scope, "code")).toContain("· image ai_native_analysis 0.1.0 · definitions episodes.v1 · cutoff NOT_RESOLVED");
    expect(rowOf(scope, "selection")).toBe("[2024-02-01T00:00Z, 2024-02-02T00:00Z) · whole binding · snapshot fixture-600 · seed 20261008");
    expect(rowOf(scope, "source")).toBe("UNBOUND · not needed for E1");
    expect(rowOf(scope, "coverage")).toBe("COMPLETE · 21 bars scanned · no cursor");
    expect(within(scope).getByText(new RegExp(`Next page · ${NO_CURSOR}`))).toBeTruthy();
    expect(screen.getByText("Next: test the claim, or pick a source to build")).toBeTruthy();
    /* Header chip = the last Activity row: the analysis became review ready. */
    expect(document.querySelector("[data-activity-chip]")?.textContent).toBe("review ready");
  });

  it("opens Expand with the code absence (digest kept), the in-process limits absence and the table; forward returns are never 0", async () => {
    await openView("study");
    const scope = await cardReady(AN_STUDY);
    fireEvent.click(within(scope).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    const expanded = within(dialog).getByText(AN_STUDY, { selector: ".t" }).closest("[data-analysis-card]") as HTMLElement;
    expect(within(expanded).getByText(CODE_RENDERED_ABSENT)).toBeTruthy();
    expect(expanded.querySelector("[data-analysis-code]")).toBeNull();
    expect(expanded.querySelector("[data-analysis-code-digest]")?.textContent).toContain(analysisDoc().code.digest);
    expect(within(expanded.querySelector("[data-enforcement]") as HTMLElement).getByText(ENFORCEMENT_IN_PROCESS)).toBeTruthy();
    expect(within(expanded).getAllByText(SYNTHETIC_NOT_SHOWN).length).toBe(2);
    expect(within(expanded).queryByText("0", { selector: "td" })).toBeNull();
  });

  // S9-F12 (F12-A1-3): the artifact table's own scroll box (02 Expand, axe scrollable-region-focusable) holds a native control, never a tab-order attribute.
  it("keeps every artifact table scroll box reachable by keyboard: an open disclosure whose summary sits inside the box", async () => {
    await openView("study");
    const scope = await cardReady(AN_STUDY);
    fireEvent.click(within(scope).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    const boxes = [...dialog.querySelectorAll<HTMLElement>(".an-artifact-table")];
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      const details = box.querySelector("details");
      expect(details?.hasAttribute("open")).toBe(true);
      const summary = details?.querySelector(":scope > summary");
      expect(summary?.textContent).toBe("artifact table");
      expect(details?.querySelector("table")).not.toBeNull();
      expect(box.querySelector("[tabindex]")).toBeNull();
    }
  });
  // end S9-F12

  it("in a session with no alpha_import row, Import source opens through the allowlist as Open Alpha Import does", async () => {
    await openView("study");
    fireEvent.click(screen.getByRole("button", { name: "Import source" }));
    await screen.findByTestId("alpha-import");
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("navigates Import source to Alpha Import through navigation.resolve and nothing else", async () => {
    // S12-P4A: Import source reads the server's alpha_import navigation row only (the row drafts.service publishes); another target's row never gates it.
    const study = writeFixture("study");
    const snap = { ...study.snapshot, available_actions: [...study.snapshot.available_actions, affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "alpha_import", ref: null } })] };
    await openView("study", (url) => (url.includes("/snapshot") ? json(200, snap) : undefined));
    fireEvent.click(screen.getByRole("button", { name: "Import source" }));
    await screen.findByTestId("alpha-import");
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("keeps Save lesson disabled without an alpha, with the reason in text", async () => {
    await openView("study");
    const scope = await cardReady(AN_STUDY);
    expect((within(scope).getByRole("button", { name: "Save lesson" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(scope).getByText(/Save lesson · no alpha pinned · a lesson belongs to an alpha profile/)).toBeTruthy();
  });
});

describe("02 ask-region (range asked, WAITING_INPUT)", () => {
  it("shows the pinned range with its bar count and snapshot, and titles the screen for the range", async () => {
    await openView("ask-region");
    const chip = await waitFor(() => {
      const element = document.querySelector("[data-selected-range]");
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(chip.textContent).toBe("@selected-range · 02-01 02:00Z → 02-01 06:00Z · 4 bars");
    expect(chip.getAttribute("title")).toBe("@selected-range → [2024-02-01T02:00Z, 2024-02-01T06:00Z) · 4 bars · snapshot fixture-600 · seed 20261008 · display only");
    expect(screen.getByText("Ask about a range")).toBeTruthy();
    expect(document.querySelector("[data-chart-selection]")).not.toBeNull(); // S4-A1: the scene selection
  });

  it("picks a range with the Rectangle and pins it as UTC refs through context.update", async () => {
    await openView("study");
    fireEvent.click(screen.getByRole("button", { name: "Rectangle" }));
    /* S4-A1: the A3 brush — press on bar 1, release on bar 3 of the market pane. */
    const pane = document.querySelector('[data-chart-pane="price"]') as HTMLElement;
    fireEvent.mouseDown(pane.querySelector('[data-hit="1"]') as Element);
    fireEvent.mouseUp(pane.querySelector('[data-hit="3"]') as Element);
    fireEvent.click(await screen.findByRole("button", { name: "Ask this range" }));
    await waitFor(() => expect(posts("/context").length).toBe(1));
    expect(posts("/context")[0].body).toMatchObject({ pin: [{ ref_kind: "UI_SELECTION", ref: `range:${MKT}:${ANCHOR + HOUR}:${ANCHOR + 4 * HOUR}` }] });
  });
});

describe("02 agent (E1 analysis by the agent, approval waiting)", () => {
  it("draws the agent's analysis card from the analysis read, with alpha not required and exposure per unit", async () => {
    await openView("agent");
    const scope = await cardReady(AN_AGENT);
    expect(rowOf(scope, "source")).toBe(`${ALPHA} · not required`);
    /* The bars read of its binding and the analysis read itself: both rows of the ledger. */
    expect(rowOf(scope, "exposure")).toBe("2 delivered · 0 EXPOSURE_REQUIRES_REVIEW · per evaluation unit");
    expect(rowOf(scope, "selection")).toContain(`· from t:${ASKED.start_inclusive_utc_ms} · ≤ 4 bars ·`);
    expect(rowOf(scope, "definition")).toBe("event_study.v1 · lower_wick_ratio >= 0.5 · window 20 · horizon 4 bars · pre 3 bars · CLOSE_TO_CLOSE");
    /* The market read receipt is drawn too. */
    expect(document.querySelector("[data-receipt-card]")).not.toBeNull();
  });

  it("shows the event study's intrabar order verbatim and the mean path as a line with a rule, gaps and a table alternative", async () => {
    await openView("agent");
    const scope = await cardReady(AN_AGENT);
    fireEvent.click(within(scope).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    expect(within(dialog).getAllByText("UNKNOWN_NOT_ASSUMED").length).toBe(2);
    const plot = within(dialog).getByRole("img", { name: /^Mean close path around matched events · mean close \/ event close - 1 over bars from event · 8 points · 5 gaps · rule at k 0/ });
    expect(within(dialog).getByText(`${PLOT_FIXTURE_CAPTION} · Mean close path around matched events`)).toBeTruthy();
    expect(plot.querySelector("[data-plot-rule]")?.getAttribute("data-plot-rule")).toBe("0");
    /* One drawn run ([-1, 0]); [-3] is a lone point; five gaps, none bridged or drawn at 0. */
    expect(plot.querySelectorAll("[data-plot-run]").length).toBe(1);
    expect([...plot.querySelectorAll("[data-plot-point]")].map((node) => node.getAttribute("data-plot-point"))).toEqual(["-3", "-1", "0"]);
    expect([...plot.querySelectorAll("[data-plot-gap]")].map((node) => node.getAttribute("data-plot-gap"))).toEqual(["-2", "1", "2", "3", "4"]);
    expect(plot.querySelector("[data-plot-x-title]")?.textContent).toBe("bars from event");
    /* PV7 F-04: the y title is a horizontal line above the plot, not a rotated label inside it. */
    expect(plot.querySelector("[data-plot-y-title]")).toBeNull();
    expect(dialog.querySelector("[data-plot-y-title]")?.textContent).toBe("mean close / event close - 1");
    /* Text alternative: the same points, values as sent. */
    fireEvent.click(within(dialog).getByRole("button", { name: PLOT_SHOW_TABLE }));
    const table = dialog.querySelector("[data-plot-table]") as HTMLElement;
    expect(within(table).getAllByText(PLOT_GAP_TEXT).length).toBe(5);
    expect(within(table).getByText("-0.0021")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: PLOT_SHOW_PLOT })).toBeTruthy();
  });

  it("shows code.rendered verbatim beside its digest, copies it, and lists the worker's enforcement", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
    await openView("agent");
    const scope = await cardReady(AN_AGENT);
    fireEvent.click(within(scope).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    const doc = agentAnalysis();
    const code = dialog.querySelector("[data-analysis-code]") as HTMLElement;
    expect(code.textContent).toBe(doc.code.rendered);
    expect(dialog.querySelector("[data-analysis-code-digest]")?.textContent).toContain(doc.code.digest);
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toBe("copied"));
    expect(writeText).toHaveBeenCalledWith(doc.code.rendered);
    const limits = dialog.querySelector(`[data-enforcement="${ANA(7)}"]`) as HTMLElement;
    expect([...limits.querySelectorAll("[data-limit]")].map((node) => node.textContent)).toEqual([
      "rlimit_asENFORCED",
      "rlimit_cpuENFORCED",
      "wall_alarmENFORCED",
      "rlimit_coreBEST_EFFORT",
      "networkNOT_ENFORCED",
      "containerNOT_APPLICABLE",
    ]);
  });

  it("shows a loose plot spec the server refused as PLOT_SPEC_INVALID, never as a plot", async () => {
    const refused = agentAnalysis();
    refused.artifacts = refused.artifacts.map((item) => (item.kind === "PLOT_SPEC" ? notPersisted({ ...item, inline_rows: null }, "PLOT_SPEC_INVALID") : item));
    await openView("agent", (url, method) => (method === "GET" && url === `${API}/analyses/${AN_AGENT}` ? json(200, refused, { ETag: refused.etag }) : undefined));
    const scope = await cardReady(AN_AGENT);
    fireEvent.click(within(scope).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    expect(within(dialog).getByText("plot spec not persisted · PLOT_SPEC_INVALID")).toBeTruthy();
    expect(dialog.querySelector("[data-plot]")).toBeNull();
  });

  it("rebuilds the same plot after a reload, from the server document alone", async () => {
    const first = await openView("agent");
    fireEvent.click(within(await cardReady(AN_AGENT)).getByRole("button", { name: "Open code" }));
    const before = within(await screen.findByRole("dialog", { name: "Conversation · expanded" })).getByRole("img", { name: /^Mean close path around matched events/ }).outerHTML;
    first.unmount();
    window.sessionStorage.clear();
    await openView("agent");
    fireEvent.click(within(await cardReady(AN_AGENT)).getByRole("button", { name: "Open code" }));
    const after = within(await screen.findByRole("dialog", { name: "Conversation · expanded" })).getByRole("img", { name: /^Mean close path around matched events/ }).outerHTML;
    expect(after).toBe(before);
    /* localStorage holds view preferences only, never plot data. */
    const stored = Object.keys(window.localStorage).map((key) => `${key}=${window.localStorage.getItem(key)}`).join("\n");
    expect(stored).not.toMatch(/mean_path|mean_rel_close|plot/);
  });

  it("renders the approval card with the estimate and allowance and sends the chosen option by id", async () => {
    await openView("agent", (url, method) =>
      method === "POST" && url.includes(`/interactions/${INT_APPROVAL}/reply`)
        ? json(200, { schema_version: "ai_native.interaction_reply.v1", interaction: approvalInteraction({ status: "ANSWERED", revision: 2, answers: [{ question_id: "allowance", option_ids: ["approve"], free_text: null }] }), turn: null, replayed: false })
        : undefined,
    );
    const approval = await waitFor(() => {
      const element = document.querySelector(`[data-approval="${INT_APPROVAL}"]`);
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(rowOf(approval, "allowance")).toBe("5 of 5 analyses used · cpu_ms 1400 of 300000");
    expect(within(approval).getByText("effect GRANT_ONE_ANALYSIS · approving runs exactly the analysis described · nothing else")).toBeTruthy();
    fireEvent.click(within(approval).getByRole("button", { name: "Approve this analysis" }));
    await waitFor(() => expect(posts(`/interactions/${INT_APPROVAL}/reply`).length).toBe(1));
    expect(posts(`/interactions/${INT_APPROVAL}/reply`)[0].body).toMatchObject({ revision: 1, skipped: false, answers: [{ question_id: "allowance", option_ids: ["approve"], free_text: null }] });
  });

  it("finds counterexamples with the negated predicate on the same binding and scan", async () => {
    const offered = s11K4Offered(); // S11-K4: the card enables from the server's per-analysis row only
    await openView("agent", (url, method) =>
      method === "POST" && url.includes(`/market-context/${MKT}/episodes`) ? json(200, { ...analysisDoc().episode_set, analysis_id: AN_STUDY })
        : method === "GET" && url === `${API}/analyses/${AN_AGENT}` ? json(200, offered, { ETag: offered.etag }) : undefined,
    );
    const scope = await cardReady(AN_AGENT);
    fireEvent.click(within(scope).getByRole("button", { name: "Find counterexamples" }));
    await waitFor(() => expect(posts("/episodes").length).toBe(1));
    expect(posts("/episodes")[0].body).toMatchObject({
      predicate: { feature: "lower_wick_ratio", op: "<", value: "0.5", params: { window: 20 } },
      scan: { binding_ref: MKT, cursor_from: `t:${ASKED.start_inclusive_utc_ms}`, max_bars: 4 },
      session_id: SID,
      labels_allowed: false,
    });
  });

  it("sends Test this claim as one message citing the analysis artifact", async () => {
    await openView("agent", (url, method) => (method === "POST" && url.includes("/messages") ? json(500, { error: { code: "X", message: "stop here" } }) : undefined));
    const scope = await cardReady(AN_AGENT);
    fireEvent.click(within(scope).getByRole("button", { name: "Test this claim" }));
    await waitFor(() => expect(posts("/messages").length).toBe(1));
    expect(posts("/messages")[0].body).toMatchObject({ attachments: [{ ref_kind: "ARTIFACT", ref: AN_AGENT }] });
    expect((posts("/messages")[0].body as { text: string }).text).toContain(AN_AGENT);
  });

  it("S12-P29: Test this claim waits while a send is being read, on the card and in Actions, and says so", async () => {
    await openView("agent", (url, method) => (method === "POST" && url.includes("/messages") ? json(202, turnReceipt()) : undefined));
    const scope = await cardReady(AN_AGENT);
    const release = holdSnapshotReads();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "a question" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await waitFor(() => expect(posts("/messages").length).toBe(1));
    await waitFor(() => expect((within(scope).getByRole("button", { name: "Test this claim" }) as HTMLButtonElement).disabled).toBe(true));
    expect(scope.textContent).toContain(SEND_WAIT_REASON);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(screen.getByRole("group", { name: "Actions list" }).textContent).toContain(`Test this claim · ${SEND_WAIT_REASON}`);
    await act(async () => {
      release();
    });
    await waitFor(() => expect((within(scope).getByRole("button", { name: "Test this claim" }) as HTMLButtonElement).disabled).toBe(false));
    expect(posts("/messages").length).toBe(1);
  });

  it("saves a lesson citing the analysis and its binding on the pinned alpha, with no value", async () => {
    await openView("agent", (url, method) => (method === "POST" && url.endsWith("/observations") ? json(201, observation({ record_id: OBS_SAVED_ID })) : undefined));
    const scope = await cardReady(AN_AGENT);
    fireEvent.click(within(scope).getByRole("button", { name: "Save lesson" }));
    const form = within(scope).getByRole("form", { name: "Save lesson" });
    fireEvent.change(within(form).getByRole("textbox", { name: "lesson" }), { target: { value: "long wicks cluster after gaps on this fixture" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record observation" }));
    await waitFor(() => expect(posts("/observations").length).toBe(1));
    expect(posts("/observations")[0].body).toMatchObject({
      alpha_id: ALPHA,
      run_id: null,
      value: null,
      refs: [{ operation_id: "aiNativeAnalysisGetV1", ref: { alpha_id: ALPHA, analysis_id: AN_AGENT, binding_ref: MKT }, receipt_read_at_utc_ms: analysisReceipt().read_at_utc_ms }],
    });
    await screen.findByText(`Lesson saved as ${OBS_SAVED_ID} · nothing on this screen is a verdict`);
  });

  it("shows the compute axis in Context verbatim", async () => {
    await openView("agent");
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const context = document.querySelector("[data-context-panel]") as HTMLElement;
    expect(rowOf(context, "compute")).toBe("analysis_v1 · 0 active · 0 queued · 0 analyses left · cpu_ms 298600 left");
  });
});

describe("02 recover (timed out vs truncated, rerun, next page)", () => {
  it("keeps the timed-out attempt (no artifact) and the truncated rescope as two distinct facts", async () => {
    await openView("recover");
    const timedOut = await cardReady(AN_TIMEOUT);
    const rescoped = await cardReady(AN_RESCOPED);
    expect(within(timedOut).getByText(TIMED_OUT_CHIP)).toBeTruthy();
    expect(within(timedOut).queryByText(TRUNCATED_CHIP)).toBeNull();
    expect(rowOf(timedOut, "artifacts")).toBe("none · no output produced · NOT_PERSISTED");
    expect(within(rescoped).getByText(TRUNCATED_CHIP)).toBeTruthy();
    expect(within(rescoped).queryByText(TIMED_OUT_CHIP)).toBeNull();
    expect(screen.getByText("Next: page the rest or test a claim → 03 Refine")).toBeTruthy();
  });

  it("pages the persisted rows by the server's cursor, with no recompute", async () => {
    await openView("recover", (url) =>
      url.startsWith(`${API}/analyses/${AN_RESCOPED}/rows`)
        ? json(200, { schema_version: "ai_native.artifact_rows.v1", analysis_id: AN_RESCOPED, artifact_id: artifact().artifact_id, offset: 2, rows: [{ t_utc_ms: ANCHOR + 7 * HOUR, index: 7, feature_value: "0.0170", forward_return: null, label_available: false }], rows_count: 9, next_cursor: null, coverage: "COMPLETE", etag: "\"rows-1\"" })
        : undefined,
    );
    const rescoped = await cardReady(AN_RESCOPED);
    fireEvent.click(within(rescoped).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(document.querySelector("[data-rows-page]")).not.toBeNull());
    expect(calls.some((call) => call.url === `${API}/analyses/${AN_RESCOPED}/rows?cursor=${ROWS_CURSOR}`)).toBe(true);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
    expect(within(rescoped).getByText(`page · rows from offset 2 · 1 of 9 · ${NO_CURSOR}`)).toBeTruthy();
  });

  it("reruns on the same binding and shows the new attempt QUEUED, never RUNNING before the server says so", async () => {
    const queued = { ...rescopedAnalysis(), status: "QUEUED" as const, attempts: [...rescopedAnalysis().attempts, attempt({ attempt_id: ANA(18), ordinal: 2, runner: "WORKER", status: "QUEUED", queue_position: 1, transitions: [{ status: "QUEUED", at_utc_ms: 1760000120000, reason_code: null }], usage: null, coverage: null })], etag: "\"an-rescoped-2\"" };
    let rerun = false;
    await openView("recover", (url, method) => {
      if (method === "POST" && url.endsWith(`/analyses/${AN_RESCOPED}/attempts`)) {
        rerun = true;
        return json(202, queued);
      }
      if (rerun && method === "GET" && url === `${API}/analyses/${AN_RESCOPED}`) return json(200, queued);
      return undefined;
    });
    const rescoped = await cardReady(AN_RESCOPED);
    fireEvent.click(within(rescoped).getByRole("button", { name: "Rerun · same binding" }));
    await waitFor(() => expect(card(AN_RESCOPED).getAttribute("data-analysis-status")).toBe("QUEUED"));
    expect(within(card(AN_RESCOPED)).getByText("queued · position 1")).toBeTruthy();
    expect(within(card(AN_RESCOPED)).queryByText("RUNNING")).toBeNull();
    expect((posts("/attempts")[0].body as { idempotency_key: string }).idempotency_key).toMatch(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/);
  });

  it("keeps the rescoped plot spec but says its data was not persisted, with the reason", async () => {
    await openView("recover");
    const scope = await cardReady(AN_RESCOPED);
    fireEvent.click(within(scope).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    const expanded = within(dialog).getByText(AN_RESCOPED, { selector: ".t" }).closest("[data-analysis-card]") as HTMLElement;
    expect(within(expanded).getByText("plot data not persisted · OUTPUT_CAP_EXCEEDED")).toBeTruthy();
    expect(within(expanded).getByText("not persisted · OUTPUT_CAP_EXCEEDED")).toBeTruthy();
    expect(expanded.querySelector("[data-plot]")).toBeNull();
    expect(expanded.querySelector("[data-analysis-code]")?.textContent).toBe(rescopedAnalysis().code.rendered);
  });

  it("lists each attempt's enforcement and the transitions verbatim in Details, and the timed-out receipt is not openable", async () => {
    await openView("recover");
    await cardReady(AN_TIMEOUT);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    fireEvent.click(screen.getByRole("button", { name: "Details ›" }));
    const dialog = screen.getByRole("dialog", { name: "Details" });
    const timedOut = dialog.querySelector(`[data-drawer-limits="${ANA(9)}"]`) as HTMLElement;
    expect(within(timedOut).getByText(`${AN_TIMEOUT} · attempt 1 · WORKER`)).toBeTruthy();
    expect([...timedOut.querySelectorAll("[data-limit]")].map((node) => node.textContent)).toEqual(["rlimit_asENFORCED", "rlimit_cpuENFORCED", "wall_alarmENFORCED", "networkBEST_EFFORT"]);
    /* enforcement null on the rescoped attempt: a typed absence, never an empty list. */
    const rescoped = dialog.querySelector(`[data-drawer-limits="${ANA(8)}"]`) as HTMLElement;
    expect(within(rescoped).getByText(ENFORCEMENT_NOT_REPORTED)).toBeTruthy();
    expect(rescoped.querySelector("[data-limit]")).toBeNull();
    expect(dialog.textContent).not.toContain("limits: rlimit_as");
    expect(within(dialog).getByText(`${AN_TIMEOUT} · attempt 1 · QUEUED → RUNNING → TIMED_OUT WALL_TIME_LIMIT`)).toBeTruthy();
    const row = dialog.querySelector(`[data-drawer-analysis="${AN_TIMEOUT}"]`) as HTMLElement;
    expect((within(row).getByRole("button", { name: "open ›" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText("none · analysis within quota")).toBeTruthy();
  });
});


/* ------------------------------------------------ PV7 browser findings (F-04) */

const CSS = () => readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");

/** The declarations of every CSS rule whose selector list contains `selector`, joined. */
function cssRule(selector: string): string {
  const css = CSS().replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (match[1].split(",").map((part) => part.trim()).includes(selector)) found.push(match[2]);
  }
  return found.join("\n");
}

describe("02 PV7 F-04 · focus return and per-card Open code", () => {
  it("returns focus to the Open code button that opened the dialog, and expands only that card", async () => {
    await openView("recover");
    const rescoped = await cardReady(AN_RESCOPED);
    await cardReady(AN_TIMEOUT);
    const opener = within(rescoped).getByRole("button", { name: "Open code" });
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    expect(dialog.querySelector(`[data-analysis-card="${AN_RESCOPED}"] [data-analysis-expand]`)).not.toBeNull();
    expect(dialog.querySelector(`[data-analysis-card="${AN_TIMEOUT}"] [data-analysis-expand]`)).toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Conversation · expanded" })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("keeps Expand conversation as its own focus target and expands every card from it", async () => {
    await openView("recover");
    await cardReady(AN_RESCOPED);
    await cardReady(AN_TIMEOUT);
    const expand = screen.getByRole("button", { name: "Expand conversation" });
    fireEvent.click(expand);
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    expect(dialog.querySelector(`[data-analysis-card="${AN_RESCOPED}"] [data-analysis-expand]`)).not.toBeNull();
    expect(dialog.querySelector(`[data-analysis-card="${AN_TIMEOUT}"] [data-analysis-expand]`)).not.toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Conversation · expanded" })).toBeNull());
    expect(document.activeElement).toBe(expand);
  });
});

describe("02 PV7 F-04 · one polite live region", () => {
  function live(): HTMLElement {
    const region = document.querySelector("[data-live-region]");
    if (!region) throw new Error("no live region");
    return region as HTMLElement;
  }

  it("is mounted on the Conversation tab, says nothing about history, and the status chips are not live", async () => {
    await openView("recover");
    await cardReady(AN_RESCOPED);
    expect(live().getAttribute("aria-live")).toBe("polite");
    expect(live().className).toContain("an-sr");
    expect(live().textContent).toBe("");
    expect(document.querySelectorAll("[aria-live]").length).toBe(1);
    for (const chip of document.querySelectorAll("[data-status-chip]")) {
      expect(chip.closest("[aria-live]")).toBeNull();
    }
  });

  it("announces a card's status change once with the server's values", async () => {
    const queued = { ...rescopedAnalysis(), status: "QUEUED" as const, attempts: [...rescopedAnalysis().attempts, attempt({ attempt_id: ANA(18), ordinal: 2, runner: "WORKER", status: "QUEUED", queue_position: 1, transitions: [{ status: "QUEUED", at_utc_ms: 1760000120000, reason_code: null }], usage: null, coverage: null })], etag: "\"an-rescoped-2\"" };
    let rerun = false;
    await openView("recover", (url, method) => {
      if (method === "POST" && url.endsWith(`/analyses/${AN_RESCOPED}/attempts`)) {
        rerun = true;
        return json(202, queued);
      }
      if (rerun && method === "GET" && url === `${API}/analyses/${AN_RESCOPED}`) return json(200, queued);
      return undefined;
    });
    const rescoped = await cardReady(AN_RESCOPED);
    expect(live().textContent).toBe("");
    fireEvent.click(within(rescoped).getByRole("button", { name: "Rerun · same binding" }));
    await waitFor(() => expect(live().textContent).toBe(`analysis ${AN_RESCOPED} · QUEUED · position 1`));
  });

  it("announces the approval answer once the server records it", async () => {
    await openView("agent", (url, method) =>
      method === "POST" && url.includes(`/interactions/${INT_APPROVAL}/reply`)
        ? json(200, { schema_version: "ai_native.interaction_reply.v1", interaction: approvalInteraction({ status: "ANSWERED", revision: 2, answers: [{ question_id: "allowance", option_ids: ["approve"], free_text: null }] }), turn: null, replayed: false })
        : undefined,
    );
    const approval = await waitFor(() => {
      const element = document.querySelector(`[data-approval="${INT_APPROVAL}"]`);
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(live().textContent).toBe("");
    fireEvent.click(within(approval).getByRole("button", { name: "Approve this analysis" }));
    await waitFor(() => expect(live().textContent).toBe(`approval ${INT_APPROVAL} · ANSWERED · answered · Approve this analysis · recorded · revision 2`));
  });
});

describe("02 PV7 F-04 · ligatures, layout and the hi-fi row rule", () => {
  it("turns programming ligatures off for every mono surface of the feature", () => {
    for (const selector of [".an-root", ".an-root .mono", ".an-root .an-code", ".an-root .an-kv .v"]) {
      const rule = cssRule(selector);
      expect(rule, selector).toMatch(/font-variant-ligatures:\s*none/);
      expect(rule, selector).toMatch(/font-feature-settings:\s*"liga" 0, "calt" 0/);
    }
  });

  it("draws an artifact head and its plot state as two rows", async () => {
    await openView("recover");
    fireEvent.click(within(await cardReady(AN_RESCOPED)).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    const state = dialog.querySelector('[data-plot-state="data-not-persisted"]') as HTMLElement;
    const holder = state.closest("[data-artifact]") as HTMLElement;
    const head = holder.querySelector("[data-artifact-head]") as HTMLElement;
    expect(head.tagName).toBe("DIV");
    expect(state.tagName).toBe("DIV");
    expect(head.contains(state)).toBe(false);
    expect(head.textContent).toContain("coverage COMPLETE");
    expect(head.textContent).not.toContain("plot data");
    expect(state.textContent).toBe("plot data not persisted · OUTPUT_CAP_EXCEEDED");
  });

  it("ends a long card id in an ellipsis with the full id in its title", async () => {
    await openView("agent");
    const scope = await cardReady(AN_AGENT);
    expect((scope.querySelector(".ah .t") as HTMLElement).getAttribute("title")).toBe(AN_AGENT);
    const rule = cssRule(".an-acard .ah .t");
    expect(rule).toMatch(/min-width:\s*0/);
    expect(rule).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("carries every collapsed row's full value in its title and wraps rows in Expand", async () => {
    await openView("agent");
    const scope = await cardReady(AN_AGENT);
    for (const row of scope.querySelectorAll(".ab .an-kv")) {
      const value = row.querySelector(".v") as HTMLElement;
      expect(value.getAttribute("title")?.startsWith(value.textContent ?? "")).toBe(true);
    }
    expect(cssRule(".an-expand-panel .an-acard .an-kv .v")).toMatch(/overflow-wrap:\s*anywhere/);
    expect(cssRule(".an-expand-panel .an-acard .an-kv .v")).toMatch(/white-space:\s*normal/);
  });

  it("closes the Actions popover on Analyze this and puts focus in the form", async () => {
    await openView("study");
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Actions list" })).getByRole("button", { name: "Analyze this" }));
    expect(screen.queryByRole("group", { name: "Actions list" })).toBeNull();
    const form = screen.getByRole("form", { name: "Analyze this" });
    await waitFor(() => expect(form.contains(document.activeElement)).toBe(true));
    expect(["INPUT", "SELECT", "TEXTAREA"]).toContain(document.activeElement?.tagName);
  });

  it("closes the Actions popover on Find counterexamples and returns focus to Actions", async () => {
    await openView("study", (url, method) =>
      method === "POST" && url.includes(`/market-context/${MKT}/episodes`) ? json(200, { ...analysisDoc().episode_set, analysis_id: AN_STUDY }) : undefined,
    );
    await cardReady(AN_STUDY);
    const actions = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(actions);
    fireEvent.click(within(screen.getByRole("group", { name: "Actions list" })).getByRole("button", { name: "Find counterexamples" }));
    expect(screen.queryByRole("group", { name: "Actions list" })).toBeNull();
    expect(document.activeElement).toBe(actions);
    await waitFor(() => expect(posts("/episodes").length).toBe(1));
  });

  it("keeps a disabled pick from closing the popover", async () => {
    await openView("study");
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const list = screen.getByRole("group", { name: "Actions list" });
    const probe = within(list).getByRole("button", { name: "Quick QuantBT probe" }) as HTMLButtonElement;
    expect(probe.disabled).toBe(true);
    fireEvent.click(probe);
    expect(screen.getByRole("group", { name: "Actions list" })).toBeTruthy();
  });

  it("lets the chart status wrap in normal flow and keeps the pane from painting over the range bar", () => {
    expect(cssRule(".an-chart-status")).toMatch(/flex-wrap:\s*wrap/);
    expect(cssRule(".an-chart-status .an-note")).toMatch(/max-width:\s*80ch/);
    // PV7 round 2: the pinned-range chip shrinks so Clear range and the UTC note keep their width at 1280.
    expect(cssRule(".an-range > [data-selected-range]")).toMatch(/text-overflow:\s*ellipsis/);
    expect(CSS()).toMatch(/\.an-range > \.an-btn,\s*\.an-range > \.an-note:last-child \{\s*flex: none;/);
    expect(cssRule(".an-chart")).toMatch(/overflow:\s*hidden/);
  });
});

/* ------------------------------------------------- Analyze this, refusals */

async function openAnalyze(view: WriteView, extra?: Override) {
  await openView(view, extra);
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  fireEvent.click(within(screen.getByRole("group", { name: "Actions list" })).getByRole("button", { name: "Analyze this" }));
  const form = screen.getByRole("form", { name: "Analyze this" });
  fireEvent.change(within(form).getByRole("textbox", { name: "question" }), { target: { value: "wide bars in the asked range" } });
  fireEvent.change(within(form).getByRole("textbox", { name: "threshold" }), { target: { value: "0.015" } });
  return form;
}

describe("02 Analyze this", () => {
  it("posts a declared spec on the pinned range and shows the 202 answer as QUEUED", async () => {
    const created = analysisDoc({ analysis_id: AN_STUDY, status: "QUEUED", attempts: [attempt({ status: "QUEUED", queue_position: 1, transitions: [{ status: "QUEUED", at_utc_ms: 1760000010000, reason_code: null }], usage: null, coverage: null })], artifacts: [], usage: null, coverage: null, episode_set: null });
    let posted = false;
    const form = await openAnalyze("ask-region", (url, method) => {
      if (method === "POST" && url === `${API}/analyses`) {
        posted = true;
        return json(202, created);
      }
      if (posted && url.startsWith(`${API}/analyses?`)) return json(200, analysisList([created]));
      if (posted && url === `${API}/analyses/${AN_STUDY}`) return json(200, created);
      return undefined;
    });
    fireEvent.click(within(form).getByRole("button", { name: "Analyze this" }));
    await waitFor(() => expect(posts("/analyses").length).toBe(1));
    const body = posts("/analyses")[0].body as { session_id: string; spec: { kind: string; inputs: object; parameters: { predicate: object } } };
    expect(body.session_id).toBe(SID);
    expect(body.spec.kind).toBe("EPISODES");
    expect(body.spec.inputs).toMatchObject({ binding_ref: MKT, cursor_from: `t:${ASKED.start_inclusive_utc_ms}`, max_bars: 4 });
    expect(body.spec.parameters.predicate).toEqual({ feature: "range_ratio", op: ">=", value: "0.015" });
    const scope = await cardReady(AN_STUDY);
    expect(scope.getAttribute("data-analysis-status")).toBe("QUEUED");
    expect(within(scope).getByText("queued · position 1")).toBeTruthy();
    expect(rowOf(scope, "usage")).toBe("not measured yet");
  });

  it("says RESOURCE_UNAVAILABLE · queue or rescope with the server's retry facts, and nothing is queued", async () => {
    const form = await openAnalyze("ask-region", (url, method) =>
      method === "POST" && url === `${API}/analyses`
        ? json(503, { error: { code: "ANALYSIS_RESOURCE_UNAVAILABLE", message: "No analysis runner is configured" }, request_id: "req-1", details: { queue_position: 3, retry_after_ms: 60000 } }, { "Retry-After": "60" })
        : undefined,
    );
    fireEvent.click(within(form).getByRole("button", { name: "Analyze this" }));
    const refusal = await waitFor(() => {
      const element = document.querySelector("[data-analyze-refusal]");
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(refusal.textContent).toBe("not queued · RESOURCE_UNAVAILABLE · queue or rescope · queue position 3 · retry after 60000 ms");
  });

  it("names the approval when the allowance is spent; nothing ran", async () => {
    const form = await openAnalyze("ask-region", (url, method) =>
      method === "POST" && url === `${API}/analyses`
        ? json(409, { error: { code: "ANALYSIS_ALLOWANCE_EXHAUSTED", message: "allowance" }, request_id: "req-2", details: { interaction_id: INT_APPROVAL, next_action_id: "interactions.reply" } })
        : undefined,
    );
    fireEvent.click(within(form).getByRole("button", { name: "Analyze this" }));
    await waitFor(() => expect(document.querySelector("[data-analyze-refusal]")?.textContent).toBe(`not queued · ${ANALYSIS_COPY.allowanceExhausted} · approval ${INT_APPROVAL}`));
  });

  it("blocks an incomplete form inline and sends nothing", async () => {
    const form = await openAnalyze("ask-region");
    fireEvent.change(within(form).getByRole("textbox", { name: "threshold" }), { target: { value: "wide" } });
    fireEvent.click(within(form).getByRole("button", { name: "Analyze this" }));
    expect(within(form).getByText("the threshold is not a decimal number")).toBeTruthy();
    expect(posts("/analyses")).toEqual([]);
  });
});

describe("02 polling (no SSE for analysis transitions)", () => {
  it("reads a running analysis again with If-None-Match until it is terminal, then stops", async () => {
    const running = analysisDoc({ status: "RUNNING", attempts: [attempt({ status: "RUNNING", transitions: [{ status: "QUEUED", at_utc_ms: 1760000010000, reason_code: null }, { status: "RUNNING", at_utc_ms: 1760000010100, reason_code: null }], usage: null })], artifacts: [], usage: null, etag: "\"an-run-1\"" });
    const done = analysisDoc({ etag: "\"an-done-1\"" });
    let reads = 0;
    serve(writeFixture("study"), (url, method) => {
      if (method === "GET" && url === `${API}/analyses/${AN_STUDY}`) {
        reads += 1;
        return reads === 1 ? json(200, running, { ETag: running.etag }) : json(200, done, { ETag: done.etag });
      }
      return undefined;
    });
    renderAt(WRITE);
    await waitFor(() => expect(document.querySelector(`[data-analysis-card="${AN_STUDY}"]`)?.getAttribute("data-analysis-status")).toBe("RUNNING"), { timeout: 4000 });
    await waitFor(() => expect(card(AN_STUDY).getAttribute("data-analysis-status")).toBe("SUCCEEDED"), { timeout: 6000 });
    const polls = calls.filter((call) => call.url === `${API}/analyses/${AN_STUDY}`);
    expect(polls.length).toBeGreaterThanOrEqual(2);
    const settled = reads;
    // The idle wait runs inside act so late query settles (snapshot, activity) are flushed, not reported as stray updates.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1300));
    });
    expect(reads).toBe(settled);
    // Wide waits: under the full suite on a loaded host the first render can take longer than the 1 s poll delay.
  }, 15000);
});

// S12-P10 (A2 §9.9, QF-SH-27)
describe("S12-P10 · 02 timeframe switch: a new binding through market-context/resolve, pinned through context.update", () => {
  const MKT_4H = `${MKT.slice(0, -1)}4`;
  const resolveAt = (url: string, method: string) => method === "POST" && url === `${API}/market-context/resolve`;

  it("resolves the pinned binding's source, symbol and range at the chosen timeframe, pins it, and keeps showing 1h until the server's pins change", async () => {
    await openView("study", (url, method) => (resolveAt(url, method) ? json(201, marketBinding({ binding_ref: MKT_4H, timeframe: "4h", interval_ms: 4 * HOUR })) : undefined));
    const group = screen.getByRole("group", { name: "Timeframe" });
    expect(group.getAttribute("data-chart-timeframe")).toBe("1h");
    fireEvent.change(within(group).getByRole("combobox", { name: "Timeframe" }), { target: { value: "4h" } });
    fireEvent.click(within(group).getByRole("button", { name: "Switch timeframe" }));
    await waitFor(() => expect(posts("/context").length).toBe(1));
    expect(posts("/market-context/resolve")).toHaveLength(1);
    expect(posts("/market-context/resolve")[0].body).toEqual({
      source_kind: "FIXTURE",
      symbol: "BTCUSDT",
      timeframe: "4h",
      range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + 24 * HOUR },
      idempotency_key: expect.any(String),
    });
    expect(posts("/context")[0].body).toMatchObject({ pin: [{ ref_kind: "MARKET", ref: MKT_4H }], unpin: [{ ref_kind: "MARKET", ref: MKT }] });
    /* The fixture server still pins the 1h binding: the chart says what the server answered, nothing optimistic. */
    await waitFor(() => expect((within(screen.getByRole("group", { name: "Timeframe" })).getByRole("button", { name: "Switch timeframe" }) as HTMLButtonElement).getAttribute("aria-busy")).toBeNull());
    expect(screen.getByRole("group", { name: "Timeframe" }).getAttribute("data-chart-timeframe")).toBe("1h");
  });

  it("a refused resolve is said verbatim in the control, pins nothing, and a resend of the same choice replays the same idempotency key", async () => {
    await openView("study", (url, method) =>
      resolveAt(url, method) ? json(409, { error: { code: "MARKET_RANGE_UNAVAILABLE", message: "only part of the range" }, request_id: "req_tf" }) : undefined,
    );
    const group = screen.getByRole("group", { name: "Timeframe" });
    fireEvent.change(within(group).getByRole("combobox", { name: "Timeframe" }), { target: { value: "1m" } });
    fireEvent.click(within(group).getByRole("button", { name: "Switch timeframe" }));
    const alert = await within(group).findByRole("alert");
    expect(alert.getAttribute("data-timeframe-refusal")).toBe("MARKET_RANGE_UNAVAILABLE");
    expect(alert.textContent).toMatch(/^not switched · MARKET_RANGE_UNAVAILABLE · .+ · request_id req_tf$/);
    expect(posts("/context")).toHaveLength(0);
    fireEvent.click(within(group).getByRole("button", { name: "Switch timeframe" }));
    await waitFor(() => expect(posts("/market-context/resolve")).toHaveLength(2));
    const [first, second] = posts("/market-context/resolve").map((call) => (call.body as { idempotency_key: string }).idempotency_key);
    expect(second).toBe(first);
  });

  it("is gated by the session's context.update affordance: a closed gate is said with its kind and nothing is resolved", async () => {
    const fixture = writeFixture("study");
    fixture.snapshot.available_actions = fixture.snapshot.available_actions.map((action) =>
      action.action_id === "context.update" ? { ...action, enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION" as const } : action,
    );
    serve(fixture);
    renderAt(WRITE);
    await waitFor(() => expect(document.querySelector("[data-market-pane]")).not.toBeNull());
    const group = screen.getByRole("group", { name: "Timeframe" });
    fireEvent.change(within(group).getByRole("combobox", { name: "Timeframe" }), { target: { value: "4h" } });
    const send = within(group).getByRole("button", { name: "Switch timeframe" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const reason = document.getElementById(send.getAttribute("aria-describedby") ?? "") as HTMLElement;
    expect(reason.textContent).toBe("Switch timeframe · your role cannot do this here");
    expect(reason.getAttribute("data-reason-kind")).toBe("NOT_PERMITTED");
    expect(posts("/market-context/resolve")).toHaveLength(0);
  });
});
// end S12-P10

describe("02 data resolver and flags", () => {
  it("resolves a fixture context with no session, draws its bars, and carries it as the first Send's initial context", async () => {
    const fixture = writeFixture("study");
    serve(null, (url, method) => {
      if (method === "POST" && url === `${API}/market-context/resolve`) return json(201, fixture.binding);
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, fixture.bars);
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, fixture.binding);
      if (method === "POST" && url === `${API}/sessions`) return json(500, { error: { code: "X", message: "stop" } });
      return undefined;
    });
    renderAt("/research/quantbt/ai-native/write");
    const resolver = await screen.findByRole("form", { name: "Data context" });
    fireEvent.click(within(resolver).getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(document.querySelector("[data-market-pane]")).not.toBeNull());
    expect(posts("/market-context/resolve")[0].body).toMatchObject({ source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + 600 * HOUR } });
    expect(posts("/market-context/resolve")[0].body).not.toHaveProperty("alpha_id");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "How wide are these bars?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(posts("/sessions").length).toBe(1));
    expect(posts("/sessions")[0].body).toMatchObject({ initial_context: { refs: [{ ref_kind: "MARKET", ref: MKT }] } });
  });

  it("offers the available range after a 409 and resolves nothing until asked again", async () => {
    serve(null, (url, method) =>
      method === "POST" && url === `${API}/market-context/resolve`
        ? json(409, { error: { code: "MARKET_RANGE_UNAVAILABLE", message: "x" }, request_id: "r", details: { available_range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + 597 * HOUR } } })
        : undefined,
    );
    renderAt("/research/quantbt/ai-native/write");
    const resolver = await screen.findByRole("form", { name: "Data context" });
    fireEvent.click(within(resolver).getByRole("button", { name: "Resolve" }));
    await within(resolver).findByText(`not resolved · ${ANALYSIS_COPY.rangeUnavailable}`);
    expect(within(resolver).getByText(/available range · \[2024-02-01T00:00Z, 2024-02-25T21:00Z\)/)).toBeTruthy();
    fireEvent.click(within(resolver).getByRole("button", { name: "Use the available range" }));
    expect((within(resolver).getByRole("textbox", { name: "end · exclusive · UTC" }) as HTMLInputElement).value).toBe("2024-02-25T21:00Z");
    expect(posts("/market-context/resolve").length).toBe(1);
  });

  it("renders one neutral notice for the analysis pieces when the analysis flag is off; chat stays usable", async () => {
    const fixture = writeFixture("study");
    serve(fixture, (url) =>
      url.startsWith(`${API}/analyses?`) || url.startsWith(`${API}/market-context/`)
        ? json(404, { error: { code: "AI_NATIVE_ANALYSIS_NOT_ENABLED", message: "off" }, request_id: "r" })
        : undefined,
    );
    renderAt(WRITE);
    await waitFor(() => expect(document.querySelector("[data-analysis-off]")).not.toBeNull());
    expect(screen.getByText(ANALYSIS_COPY.notEnabled)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(screen.getByText("Analyze this · analysis not available here")).toBeTruthy();
  });
});

/* ------------------------------------------------------------- a11y facts */

describe("02 accessibility facts", () => {
  it("names the chart as an image with a text alternative and keeps disabled reasons as text", async () => {
    await openView("study");
    expect(screen.getByRole("img", { name: /^chart · 1 panes: BTCUSDT 1h candles \(price\) · layers: BTCUSDT 1h candles · market · solid · current/ })).toBeTruthy(); // S4-A1: A3 sceneText
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const list = screen.getByRole("group", { name: "Actions list" });
    expect(within(list).getByText("Quick QuantBT probe · SOURCE_UNBOUND · no source pinned")).toBeTruthy();
    expect(within(list).getByText("Send to full verification · needs a registered version · register the draft on 03 first")).toBeTruthy(); // S12-P4A (QF-02-30)
  });

  it("has the shell landmarks, one live region on every agent tab (DX-136) and no unnamed button", async () => {
    await openView("agent");
    await cardReady(AN_AGENT);
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "AI Native focus" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Chart and dock" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    /* S4-A1 F-06: the Activity list is not live; the screen's one live region is the overlay status. */
    expect(document.querySelector("[data-activity-list]")).not.toBeNull();
    expect(document.querySelector("[data-activity-list]")?.hasAttribute("aria-live")).toBe(false);
    expect(document.querySelectorAll("[aria-live]").length).toBe(1);
    expect(document.querySelector("[aria-live]")?.hasAttribute("data-live-region")).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(document.querySelectorAll("[aria-live]").length).toBe(1);
    fireEvent.click(screen.getByRole("tab", { name: "Conversation" }));
    expect(document.querySelectorAll("[aria-live]").length).toBe(1);
    const unnamed = screen.getAllByRole("button").filter((button) => (button.textContent ?? "").trim() === "" && !button.getAttribute("aria-label"));
    expect(unnamed).toEqual([]);
  });

  it("uses no tab order, no scrolling focus, no number formatting and no raw colour in the 02 sources", () => {
    const root = join(process.cwd(), "src", "features", "ai-native");
    for (const file of ["screens/WriteIndicator.tsx", "screens/AnalysisCard.tsx", "screens/MarketResolver.tsx", "state/writeIndicator.ts", "state/useAnalysis.ts", "api/analysisClient.ts"]) {
      const text = readFileSync(join(root, file), "utf8");
      expect(text, file).not.toMatch(/tabindex|tabIndex|scrollIntoView|toFixed\(|\bIntl\.|toLocaleString|parseFloat|localStorage|TradingView|\bPine\b|QuantView|#[0-9a-fA-F]{3,8}\b/);
    }
  });

  it("scopes every 02 query key by actor and workspace", () => {
    for (const key of [
      aiNativeKeys.marketBinding("u1", "ws", MKT),
      aiNativeKeys.marketBars("u1", "ws", MKT, null),
      aiNativeKeys.analyses("u1", "ws", SID),
      aiNativeKeys.analysis("u1", "ws", AN_AGENT),
      aiNativeKeys.analysisRows("u1", "ws", AN_AGENT, ROWS_CURSOR),
    ]) {
      expect(belongsToScope(key, "u1", "ws")).toBe(true);
      expect(belongsToScope(key, "u2", "ws")).toBe(false);
    }
  });
});

// S11-B1
describe("S11-B1 · BR-49 Import source without a session, BR-115 Path B `Draft a source from this`", () => {
  const COLD = "/research/quantbt/ai-native/write";

  it("offers Import source from the session-less cold-entry read and navigates through navigation.resolve only", async () => {
    serve(null, (url) => (url === `${API}/drafts/cold-entry` ? json(200, coldEntryDoc(), { ETag: '"cold-1"' }) : undefined));
    renderAt(COLD);
    const button = (await screen.findByRole("button", { name: "Import source" })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await screen.findByTestId("alpha-import");
    expect(calls.some((call) => call.url === `${API}/drafts/cold-entry`)).toBe(true);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("keeps Import source disabled with its reason when the cold-entry read is refused or offers it disabled", async () => {
    serve(null, (url) => (url === `${API}/drafts/cold-entry` ? json(404, { error: { code: "AI_NATIVE_DRAFTS_NOT_ENABLED", message: "off" }, request_id: "r" }) : undefined));
    renderAt(COLD);
    const button = (await screen.findByRole("button", { name: "Import source" })) as HTMLButtonElement;
    await waitFor(() => expect(calls.some((call) => call.url === `${API}/drafts/cold-entry`)).toBe(true));
    expect(button.disabled).toBe(true);
    expect(document.body.textContent).toContain("Import source · navigation.resolve is not offered yet");
    cleanup();
    const refused = coldEntryDoc();
    refused.available_actions = refused.available_actions.map((action) => (action.action_id === "navigation.resolve" ? { ...action, enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION" as const } : action));
    serve(null, (url) => (url === `${API}/drafts/cold-entry` ? json(200, refused) : undefined));
    renderAt(COLD);
    const again = (await screen.findByRole("button", { name: "Import source" })) as HTMLButtonElement;
    await waitFor(() => expect(calls.some((call) => call.url === `${API}/drafts/cold-entry`)).toBe(true));
    expect(again.disabled).toBe(true);
    expect(document.body.textContent).not.toContain("Import source · navigation.resolve is not offered yet");
  });

  function pathBFixture(withAffordance = true) {
    const fixture = writeFixture("study");
    if (withAffordance) {
      fixture.snapshot = { ...fixture.snapshot, available_actions: [...fixture.snapshot.available_actions, affordance({ action_id: "drafts.create", effect_class: "APPLY_WORKSPACE" })] };
    }
    return fixture;
  }

  function draftReads(url: string, method: string): Response | undefined {
    if (method !== "GET") return undefined;
    if (url === `${API}/drafts/${DFT}`) return json(200, draftDoc());
    if (url.startsWith(`${API}/drafts/${DFT}/revisions/`) && !url.endsWith("/contract")) return json(200, draftRevision());
    if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, previewList([], null, null));
    return undefined;
  }

  it("drafts a source from the SUCCEEDED attempt with an ANALYSIS origin, and prints the server's refusal of a second click", async () => {
    let answer: Response = json(201, draftDoc());
    serve(pathBFixture(), (url, method) => (method === "POST" && url === `${API}/drafts` ? answer : draftReads(url, method)));
    renderAt(WRITE);
    await waitFor(() => expect(document.querySelector(`[data-analysis-card="${AN_STUDY}"] .af`)).not.toBeNull());
    const button = within(card(AN_STUDY)).getByRole("button", { name: "Draft a source from this" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("data-action-id")).toBe("drafts.create");
    expect(button.title).toBe(`drafts.create · cites ${AN_STUDY} attempt 1 · definition copied as comments · write ALPHA_CONTRACT yourself · nothing registered`);
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(calls.filter((call) => call.method === "POST" && call.url === `${API}/drafts`).length).toBe(1));
    const sent = calls.find((call) => call.method === "POST" && call.url === `${API}/drafts`)?.body as Record<string, unknown>;
    expect(sent.origin).toEqual({ kind: "ANALYSIS", analysis_id: AN_STUDY, attempt_ordinal: 1 });
    expect(sent.session_id).toBe(SID);
    expect(typeof sent.idempotency_key).toBe("string");
    answer = json(409, { error: { code: "AI_NATIVE_DRAFT_ORIGIN_NOT_CITABLE", message: "Only a SUCCEEDED or PARTIAL analysis attempt can start a draft." }, request_id: "r" });
    await act(async () => {
      fireEvent.click(within(card(AN_STUDY)).getByRole("button", { name: "Draft a source from this" }));
    });
    const note = await waitFor(() => {
      const element = document.querySelector(`[data-analysis-card="${AN_STUDY}"] [data-analysis-draft-note]`);
      if (!element) throw new Error("no draft note");
      return element;
    });
    expect(note.textContent).toContain("Draft a source from this · not created");
  });

  it("stays closed with its reason for an attempt that is still running and without the drafts.create affordance", async () => {
    const running = pathBFixture();
    running.analyses = [analysisDoc({ status: "RUNNING", attempts: [s11Attempt({ status: "RUNNING" })] })];
    serve(running);
    renderAt(WRITE);
    await waitFor(() => expect(document.querySelector(`[data-analysis-card="${AN_STUDY}"] .af`)).not.toBeNull());
    expect((within(card(AN_STUDY)).getByRole("button", { name: "Draft a source from this" }) as HTMLButtonElement).disabled).toBe(true);
    expect(card(AN_STUDY).textContent).toContain("attempt 1 is RUNNING · only a SUCCEEDED or PARTIAL attempt can start a draft");
    cleanup();
    serve(pathBFixture(false));
    renderAt(WRITE);
    await waitFor(() => expect(document.querySelector(`[data-analysis-card="${AN_STUDY}"] .af`)).not.toBeNull());
    expect((within(card(AN_STUDY)).getByRole("button", { name: "Draft a source from this" }) as HTMLButtonElement).disabled).toBe(true);
    expect(card(AN_STUDY).textContent).toContain("drafts.create is not offered on this view");
    expect(calls.filter((call) => call.method === "POST" && call.url === `${API}/drafts`)).toEqual([]);
  });
});
// end S11-B1

// S11-K4 (F2 leftover, DX-304): the card's `Find counterexamples` is the server's per-analysis affordance.
function s11K4Offered(patch: Partial<ActionAffordance> = {}): AiNativeAnalysis {
  const doc = agentAnalysis();
  return { ...doc, etag: `${doc.etag}-k4`, available_actions: [affordance({ action_id: "analysis.find_counterexamples", target_ref: AN_AGENT, effect_class: "ANALYZE_BOUNDED",
    required_inputs: ["predicate", "scan", "idempotency_key"], ...patch })] };
}

describe("S11-K4 · 02 card Find counterexamples from the analysis read's affordance", () => {
  const counterButton = (scope: HTMLElement) => within(scope).getByRole("button", { name: "Find counterexamples" }) as HTMLButtonElement;

  it("without a published row the card offers nothing, says so, and a click sends nothing", async () => {
    await openView("agent");
    const scope = await cardReady(AN_AGENT);
    expect(agentAnalysis().available_actions).toBeUndefined();
    expect(counterButton(scope).disabled).toBe(true);
    expect(counterButton(scope).getAttribute("data-action-id")).toBe("analysis.find_counterexamples");
    expect(scope.querySelector("[data-reason]")?.textContent).toContain(`Find counterexamples · ${COUNTER_CARD_NOT_OFFERED}`);
    fireEvent.click(counterButton(scope));
    expect(posts("/episodes")).toEqual([]);
  });

  it("a disabled row shows the server's reason and detail; a row for another analysis is not this card's", async () => {
    const refused = s11K4Offered({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_COMPARABLE",
      reason_detail: `${AN_AGENT} ran on ${MKT} · the session pins mkt_zzzzzzzzzzzzzzzzzzzz · align the binding first` });
    await openView("agent", (url, method) => (method === "GET" && url === `${API}/analyses/${AN_AGENT}` ? json(200, refused, { ETag: refused.etag }) : undefined));
    const scope = await cardReady(AN_AGENT);
    expect(counterButton(scope).disabled).toBe(true);
    expect(scope.querySelector("[data-reason]")?.textContent).toContain("Find counterexamples · not comparable · align the binding first");
    expect(scope.querySelector("[data-reason-detail]")?.textContent).toContain("align the binding first");
    fireEvent.click(counterButton(scope));
    expect(posts("/episodes")).toEqual([]);
    cleanup();
    const other = s11K4Offered({ target_ref: AN_STUDY });
    await openView("agent", (url, method) => (method === "GET" && url === `${API}/analyses/${AN_AGENT}` ? json(200, other, { ETag: other.etag }) : undefined));
    expect(counterButton(await cardReady(AN_AGENT)).disabled).toBe(true);
  });
});
// end S11-K4
