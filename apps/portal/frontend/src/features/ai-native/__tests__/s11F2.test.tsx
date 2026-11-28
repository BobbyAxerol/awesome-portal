/**
 * S11-F2 · wave-5 audit fixes on the frontend.
 *
 * Proves: the 01 Actions rows read the server's affordances (C-M2): a
 * disabled row says the server's reason, an enabled `experiments.prepare`
 * with the plan axis's registered source runs the probe, `navigation.resolve`
 * opens New Run for a registered version, `analysis.find_counterexamples`
 * scans the negation of the analysis the server names; a fixed reason stays
 * only for an action the server publishes no row for. 04 never prints an
 * unpublished count as 0 (A 3.9) and no shipped string blames a backend
 * (A 3.10). The 06 / 03 check row tells loading, a refused read and an empty
 * read apart (C-M1). The S11 dialogs (Switch to retrospective, Edit brief,
 * Compare with baseline) keep Tab inside, and Esc closes them and returns
 * focus to the opener (CA-23; Branch is in `s11B4.test.tsx`).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { useState } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { fitPaneHeights } from "../chart/fit";
import { buildScene } from "../chart/scene";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import type { AiNativeBaselineComparability, AiNativeBrief, AiNativeEvaluationScope, SessionSnapshot } from "../api/types";
import { NAVIGATION_TARGETS, sessionPath } from "../routes";
import { CHECK_READING, CheckCandidateRow, checkLine } from "../screens/CheckCandidate";
import { BaselineDrawer } from "../screens/BaselineCompare";
import { BriefCard } from "../screens/BriefCard";
import { START_ACTION_REASONS } from "../screens/StartResearch";
import { EvaluationScopeBanner } from "../shell/ScopeBanner";
import { reasonText } from "../state/axes";
import { useSessionBrief } from "../state/brief";
import { counterexampleRequest } from "../state/counterexamples";
import { COUNTS_TITLE } from "../state/verify";
import { batchRunStage, batchView, blockedLine, COUNT_NOT_PUBLISHED, countedPhrase, notStartedText, reviewRemainingTitle } from "../state/verifyBatch";
import { affordance, analysisDoc, AN_STUDY, json, listPage, MKT, pathAFixture, r3Validation, session, snapshot, SID } from "./fixtures";
import { latestDoc } from "./s11B1Fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const CONTRACTS = join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native");
const XPT = "xpt_i2y4daxjdm6jvxbaik3o";
const SOURCE = { kind: "REGISTERED_ALPHA_VERSION" as const, alpha_id: "a-memory", alpha_version_id: "av_a-memory_1_1_0", digest: `sha256:${"cd".repeat(32)}` };
const NEW_AN = "an_cccccccccccccccccccc";

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Handler = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | Promise<Response> | undefined;

function serve(handler: Handler) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = await handler(url, method, body);
      if (answer) return answer;
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/sessions`) && method === "GET" && !url.includes(`/${SID}`)) return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}
const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.includes(fragment));

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}</div>;
}
const where = () => screen.getByTestId("where").textContent;

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ 01 Actions */

function startSnapshot(actions: ReturnType<typeof affordance>[], plan: SessionSnapshot["axes"]["plan"] = null): SessionSnapshot {
  const base = snapshot();
  return snapshot({ axes: { ...base.axes, plan }, available_actions: [affordance(), ...actions] });
}

async function openStart(snap: SessionSnapshot, extra: Handler = () => undefined) {
  serve((url, method, body) => extra(url, method, body) ?? (url.includes("/snapshot") ? json(200, snap) : url.startsWith("/api/v1/research/datasets") ? json(200, { datasets: [] }) : undefined));
  render(
    <QueryClientProvider client={client()}>
      <MemoryRouter initialEntries={[sessionPath(SID)]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/new" element={<div data-testid="new-run">new run</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(calls.some((call) => call.url.includes("/snapshot"))).toBe(true));
  await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
}

function openActions(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  return document.querySelector("[data-actions-popover]") as HTMLElement;
}
/** The visible `<label> · <reason>` line of a disabled row, or null when the row is an enabled button. */
function reasonLine(pop: HTMLElement, label: string): string | null {
  const button = within(pop).getByRole("button", { name: label });
  if (!button.hasAttribute("disabled")) return null;
  const line = [...pop.querySelectorAll("*")].map((node) => node.textContent ?? "").find((text) => text.startsWith(`${label} · `) && !text.includes("\n"));
  return line ?? null;
}

describe("S11-F2 · 01 Actions from the server's affordances (C-M2)", () => {
  it("runs the probe through experiments.prepare with the plan axis's registered source, opens New Run, and says the server's reason on a disabled row", async () => {
    const snap = startSnapshot(
      [
        affordance({ action_id: "experiments.prepare", effect_class: "PREPARE_EXPERIMENT" }),
        affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "ai_native_loop", ref: null } }),
        affordance({ action_id: "experiments.dispatch_remaining", enabled: false, reason_code: "AI_NATIVE_REASON_NOTHING_REMAINING", effect_class: "APPROVE_DISPATCH" }),
      ],
      { experiment_id: XPT, plan_revision_id: "pl_kldbjlzhijecy3rrvhc3", seq: 1, compilation_status: "READY_TO_APPROVE", derived: "CURRENT", registered_source: SOURCE },
    );
    await openStart(snap, (url, method) => (url === `${API}/experiments` && method === "POST" ? json(201, { experiment: { experiment_id: XPT } }) : undefined));
    let pop = openActions();
    expect(reasonLine(pop, "Quick QuantBT probe")).toBeNull();
    expect(reasonLine(pop, "Send to full verification")).toBeNull();
    expect(reasonLine(pop, "Run this batch")).toBe(`Run this batch · ${reasonText("AI_NATIVE_REASON_NOTHING_REMAINING")}`);
    // S12-P4A (QF-01-11): with a session and an enabled prepare row, Test this claim opens 02 Write (no always-disabled row).
    expect(reasonLine(pop, "Test this claim")).toBeNull();
    // No row published for drafts.create / observations.create / the counterexample action: the fixed reasons stay.
    expect(reasonLine(pop, "Keep this, try another direction")).toBe(`Keep this, try another direction · ${START_ACTION_REASONS.keep}`);
    expect(reasonLine(pop, "Save lesson")).toBe(`Save lesson · ${START_ACTION_REASONS.lesson}`);
    expect(reasonLine(pop, "Find counterexamples")).toBe(`Find counterexamples · ${START_ACTION_REASONS.counter}`);

    fireEvent.click(within(pop).getByRole("button", { name: "Send to full verification" }));
    await waitFor(() => expect(where()).toBe(NAVIGATION_TARGETS.new_run()));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
    cleanup();

    await openStart(snap, (url, method) => (url === `${API}/experiments` && method === "POST" ? json(201, { experiment: { experiment_id: XPT } }) : undefined));
    pop = openActions();
    fireEvent.click(within(pop).getByRole("button", { name: "Quick QuantBT probe" }));
    await waitFor(() => expect(posts("/experiments")).toHaveLength(1));
    expect(posts("/experiments")[0]!.body).toMatchObject({ session_id: SID, spec: { source: SOURCE } });
    await waitFor(() => expect(where()).toBe(NAVIGATION_TARGETS.ai_native_verify(SID)));
  });

  it("a disabled prepare / counterexample row says the server's reason; no registered version says so even with navigation offered", async () => {
    const snap = startSnapshot([
      affordance({ action_id: "experiments.prepare", enabled: false, reason_code: "AI_NATIVE_REASON_DEPENDENCY_REQUIRED", effect_class: "PREPARE_EXPERIMENT" }),
      affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED" }),
      affordance({ action_id: "analysis.find_counterexamples", enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS", reason_detail: "no finished episode analysis in this session", effect_class: "ANALYZE_BOUNDED" }),
    ]);
    await openStart(snap);
    const pop = openActions();
    expect(reasonLine(pop, "Quick QuantBT probe")).toBe(`Quick QuantBT probe · ${reasonText("AI_NATIVE_REASON_DEPENDENCY_REQUIRED")}`);
    expect(reasonLine(pop, "Test this claim")).toBe(`Test this claim · ${reasonText("AI_NATIVE_REASON_DEPENDENCY_REQUIRED")}`);
    expect(reasonLine(pop, "Compare with baseline")).toBe(`Compare with baseline · ${reasonText("AI_NATIVE_REASON_DEPENDENCY_REQUIRED")}`);
    expect(reasonLine(pop, "Find counterexamples")).toBe(`Find counterexamples · ${reasonText("AI_NATIVE_REASON_NO_EPISODE_ANALYSIS")}`);
    expect(reasonLine(pop, "Send to full verification")).toBe(`Send to full verification · ${reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION")}`);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("S12-P29: a closed row keeps the server's detail in its disclosure; the drawn reason stays the code's words", async () => {
    const snap = startSnapshot([
      affordance({ action_id: "experiments.prepare", effect_class: "PREPARE_EXPERIMENT", enabled: false, reason_code: "AI_NATIVE_REASON_DEPENDENCY_REQUIRED", reason_detail: "QuantBT run flags are off" }),
      affordance({ action_id: "experiments.dispatch_remaining", enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "not approved yet", effect_class: "APPROVE_DISPATCH" }),
    ]);
    await openStart(snap);
    const pop = openActions();
    expect(reasonLine(pop, "Run this batch")).toBe(`Run this batch · ${reasonText("AI_NATIVE_REASON_NOT_IN_PHASE")}`);
    const details = [...pop.querySelectorAll("[data-reason-detail]")].map((node) => node.textContent);
    expect(details).toContain("detailsnot approved yet");
    expect(details).toContain("detailsQuantBT run flags are off");
  });

  it("Find counterexamples reads the analysis the server names and posts its negation with counter_of_analysis_id; the line is the answer's", async () => {
    const snap = startSnapshot([affordance({ action_id: "analysis.find_counterexamples", target_ref: AN_STUDY, effect_class: "ANALYZE_BOUNDED" })]);
    const study = analysisDoc();
    await openStart(snap, (url, method) => {
      if (url.startsWith(`${API}/analyses/${AN_STUDY}`) && method === "GET") return json(200, study, { ETag: '"an-1"' });
      if (url === `${API}/market-context/${MKT}/episodes` && method === "POST") return json(200, { ...study.episode_set, analysis_id: NEW_AN });
      return undefined;
    });
    const pop = openActions();
    fireEvent.click(within(pop).getByRole("button", { name: "Find counterexamples" }));
    await waitFor(() => expect(posts("/episodes")).toHaveLength(1));
    const sent = posts("/episodes")[0]!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ counter_of_analysis_id: AN_STUDY, session_id: SID, predicate: { feature: "range_ratio", op: "<", value: "0.015" }, scan: { binding_ref: MKT }, labels_allowed: false });
    expect(typeof sent.idempotency_key).toBe("string");
    await waitFor(() => expect(document.querySelector("[data-counter-note]")?.textContent).toBe(`counterexamples of ${AN_STUDY} · ${NEW_AN} · matched 3 · eligible 2 · read it on 02 Write`));
  });

  it("builds no request for `==` (no single negation)", () => {
    const study = analysisDoc();
    const equality = analysisDoc({ spec: { ...study.spec, parameters: { ...(study.spec as { parameters: object }).parameters, predicate: { feature: "range_ratio", op: "==", value: "1" } } } as typeof study.spec });
    expect(counterexampleRequest(equality, SID, "k")).toBeNull();
    expect(counterexampleRequest(study, SID, "k")?.body).toMatchObject({ counter_of_analysis_id: AN_STUDY, predicate: { op: "<" } });
  });
});

/* -------------------------------------------------------- 04 typed absence */

describe("S11-F2 · 04 never prints an unpublished count as 0 (A 3.9)", () => {
  it("titles, the blocked note and the stage say `count not published`; a published count is printed as is", () => {
    expect(reviewRemainingTitle(null)).toBe(`new plan revision for the not-started runs (${COUNT_NOT_PUBLISHED}) · asks a new approval · reused and admitted nodes keep their keys`);
    expect(reviewRemainingTitle(3)).toBe("new plan revision for the 3 not-started runs · asks a new approval · reused and admitted nodes keep their keys");
    expect(blockedLine(null)).toBe(`not-started runs are blocked · ${COUNT_NOT_PUBLISHED}`);
    expect(blockedLine(0)).toBe("0 not started are blocked");
    expect(countedPhrase(null, "reused runs")).toBe(`the reused runs (${COUNT_NOT_PUBLISHED})`);
    expect(notStartedText(null)).toBe(`not started · ${COUNT_NOT_PUBLISHED}`);
    for (const text of [reviewRemainingTitle(null), blockedLine(null), countedPhrase(null, "runs"), notStartedText(null)]) expect(text).not.toMatch(/\b0\b|N\/A| - /);
  });

  it("an EXPIRED approval with no published counts is `recover` (the server gates Review remaining work), never `approved`", () => {
    const plan = { compilation_status: "READY_TO_APPROVE" } as Parameters<typeof batchView>[0]["plan"];
    expect(batchView({ plan, approval: { effective: "EXPIRED" }, detail: { dispatch_control: null, task_state: null } as never, selected: "planned" })).toBe("recover");
    expect(batchView({ plan, approval: { effective: "EXPIRED" }, detail: { counts: { not_started_nodes: 0 }, dispatch_control: null, task_state: null } as never, selected: "planned" })).toBe("approved");
  });

  it("the reconciled stage says the count is not published", () => {
    const node = { node_id: "nod_aaaaaaaaaaaaaaaaaaaa", node_key: "a.w1", state: "ADMITTED" } as unknown as Parameters<typeof batchRunStage>[0]["node"];
    const stage = batchRunStage({ view: "running", node, runtime: "REAL", notStarted: null, reconciled: { answer: "FOUND" } as never, runId: "rrun_0123456789abcdef0123456789abcdef", dispatched: null });
    expect(stage?.detail).toContain(`not started · ${COUNT_NOT_PUBLISHED}`);
  });
});

/* -------------------------------------------------------- copy sweep (A 3.10) */

const FE_ROOT = resolve(__dirname, "..");
function productSources(dir = FE_ROOT): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__") return [];
    if (statSync(path).isDirectory()) return productSources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}
function shipped(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

describe("S11-F2 · no shipped string blames a party (A 3.10)", () => {
  it("COUNTS_TITLE is a scope statement and no shipped string names a backend, codex or a wave", () => {
    expect(COUNTS_TITLE).toBe("canonical counts · compute and reuse nodes only · validation / review nodes not counted");
    const hits = productSources()
      .map((path) => ({ path, text: shipped(readFileSync(path, "utf8")) }))
      .flatMap(({ path, text }) => text.split("\n").filter((line) => /\bbackend\b|\bcodex\b|\bwave\b/i.test(line)).map((line) => `${path.slice(FE_ROOT.length)}: ${line.trim()}`));
    expect(hits).toEqual([]);
  });
});

/* -------------------------------------------------------- check row (C-M1) */

describe("S11-F2 · the check row tells loading, a refused read and an empty read apart (C-M1)", () => {
  const draft = pathAFixture("applied").draft;

  it("checkLine: reading → NOT_READABLE · code → NOT_RUN; a record always wins", () => {
    expect(checkLine(null, draft.head.source_digest, { pending: true, refusal: null })).toMatchObject({ value: CHECK_READING, absent: true });
    expect(checkLine(null, draft.head.source_digest, { pending: false, refusal: { code: "AI_NATIVE_DRAFTS_NOT_ENABLED", message: "Not found." } }))
      .toMatchObject({ value: "NOT_READABLE · AI_NATIVE_DRAFTS_NOT_ENABLED", absent: true });
    expect(checkLine(null, draft.head.source_digest, { pending: false, refusal: null })).toMatchObject({ value: "NOT_RUN · no check on these bytes" });
    const record = r3Validation("FAIL");
    expect(checkLine(record, draft.head.source_digest, { pending: true, refusal: null }).value).toContain(record.validation_id);
  });

  async function row(answer: () => Promise<Response>) {
    serve((url) => (url.includes("/authoring/validations?") ? answer() : undefined));
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <CheckCandidateRow actor="usr_memory_a" workspaceKey="ws1" draft={draft} sessionId={SID} sessionDraft checkAffordance={affordance({ action_id: "authoring.validate", effect_class: "PREVIEW_CANDIDATE" })} onChecked={() => undefined} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return () => document.querySelector("[data-check-candidate]")?.textContent ?? "";
  }

  it("draws `reading the latest check…` while the read is in flight, never NOT_RUN", async () => {
    const text = await row(() => new Promise<Response>(() => undefined));
    await waitFor(() => expect(text()).toContain(CHECK_READING));
    expect(text()).not.toContain("NOT_RUN");
  });

  it("draws NOT_READABLE with the code when the read is refused, never NOT_RUN", async () => {
    const text = await row(async () => json(503, { error: { code: "VALIDATION_UNAVAILABLE", message: "down" }, request_id: "r" }));
    await waitFor(() => expect(text()).toContain("NOT_READABLE · VALIDATION_UNAVAILABLE"));
    expect(text()).not.toContain("NOT_RUN");
  });

  it("draws NOT_RUN only when the read answered with no record", async () => {
    const text = await row(async () => json(200, latestDoc(null)));
    await waitFor(() => expect(text()).toContain("NOT_RUN · no check on these bytes"));
  });
});

/* ------------------------------------------------- S11 dialogs (CA-23) */

/** Tab from the last focusable wraps to the first, Shift+Tab from the first to the last, Esc closes and focus returns to `opener`. */
async function expectTrapped(dialogName: string, opener: HTMLElement) {
  const dialog = screen.getByRole("dialog", { name: dialogName });
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(dialog.contains(document.activeElement)).toBe(true);
  const items = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], textarea:not([disabled]), input:not([disabled]), select:not([disabled])")];
  expect(items.length).toBeGreaterThan(1);
  items[items.length - 1]!.focus();
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab" });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(items[items.length - 1]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull());
  expect(document.activeElement).toBe(opener);
  expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
}

const sample = (family: string, name: string) => JSON.parse(readFileSync(join(CONTRACTS, family, "samples", `${name}.json`), "utf8")) as { responses: Record<string, unknown> };

describe("S11-F2 · S11 dialogs keep focus inside and Esc returns it (CA-23)", () => {
  it("Switch to retrospective (02 scope banner)", async () => {
    const scope: AiNativeEvaluationScope = {
      schema_version: "ai_native.evaluation_scope.v1", session_id: SID, mode: "CAUSAL", scope_id: null, seq: 0, cutoff_rule: "T_OPEN_PLUS_INTERVAL_LE_CUTOFF",
      causal_task_kinds: ["AUTHORING"], inherited_from_branch_id: null, exposure: "KEPT", history: [],
      available_actions: [affordance({ action_id: "evaluation_scope.switch_retrospective", target_ref: SID, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" })],
      etag: '"scope-1"', as_of_utc_ms: 1,
    };
    serve((url) => (url.endsWith("/evaluation-scope") ? json(200, scope, { ETag: '"scope-1"' }) : undefined));
    render(
      <QueryClientProvider client={client()}>
        <EvaluationScopeBanner actor="usr_memory_a" workspaceKey="ws1" sessionId={SID} />
      </QueryClientProvider>,
    );
    const opener = await screen.findByRole("button", { name: "Switch to retrospective" });
    opener.focus();
    fireEvent.click(opener);
    await expectTrapped("Switch to retrospective", opener);
  });

  it("Edit brief (01 brief card)", async () => {
    const brief = { ...(sample("briefs", "brief-two-revisions").responses.aiNativeSessionBriefGetV1 as AiNativeBrief), session_id: SID };
    serve((url) => (url === `${API}/sessions/${SID}/brief` ? json(200, brief, { ETag: brief.etag }) : undefined));
    function Row({ k, v }: { k: string; v: string }) {
      return <div data-row={k}>{v}</div>;
    }
    function Card() {
      const read = useSessionBrief("usr_memory_a", "ws1", SID);
      return <BriefCard dataLabel={null} sessionId={SID} read={read} announce={() => undefined} Row={Row} draftEntries={{ template: null, blank: null }} />;
    }
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <Card />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit brief" }).hasAttribute("disabled")).toBe(false));
    const opener = screen.getByRole("button", { name: "Edit brief" });
    opener.focus();
    fireEvent.click(opener);
    await expectTrapped("Edit brief", opener);
  });

  it("Compare with baseline (05 drawer)", async () => {
    const body = sample("baseline", "baseline-batch-pairs").responses.aiNativeBaselineComparabilityGetV1 as AiNativeBaselineComparability;
    calls = [];
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Compare with baseline
          </button>
          {open ? <BaselineDrawer body={body} runtime={null} onClose={() => setOpen(false)} /> : null}
        </>
      );
    }
    render(<MemoryRouter><Host /></MemoryRouter>);
    const opener = screen.getByRole("button", { name: "Compare with baseline" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Compare with baseline" });
    // A drawer with one control (Close) keeps focus on it on Tab.
    const items = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]")];
    if (items.length > 1) {
      await expectTrapped("Compare with baseline", opener);
      return;
    }
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Compare with baseline" })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

/* --------------------------------------- strict lane finding · chart pane heads re-fit */

describe("S11-F2 · a pane head that grows re-fits the panes (axe scrollable-region-focusable on 02 after a preview request)", () => {
  it("observes every pane head; a head entry re-measures the chrome and keeps the plot height", () => {
    const callbacks: ((entries: { target?: Element; contentRect: { height: number } }[]) => void)[] = [];
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: (entries: { target?: Element; contentRect: { height: number } }[]) => void) {
          callbacks.push(callback);
        }
        observe(target: Element) {
          observed.push(target);
        }
        disconnect() {}
      },
    );
    try {
      const state = pathAFixture("applied");
      const scene = buildScene({ market: { page: state.bars, snapshot: { ref: state.binding.snapshot.ref, digest: state.binding.snapshot.digest } }, previews: [{ preview: state.previews[1], running_preview_id: null }], binding: state.revisions[1].plot_binding });
      render(<div className="an-chart">{svgChartAdapter.render(scene, { onCursor: () => undefined, onBrush: () => undefined, onLegendAction: () => undefined })}</div>);
      const plot = document.querySelector("[data-chart-plot]") as HTMLElement;
      const heads = [...plot.querySelectorAll<HTMLElement>(".an-cs-pane-head")];
      expect(heads.length).toBe(scene.panes.length);
      for (const head of heads) expect(observed).toContain(head);
      act(() => callbacks.forEach((callback) => callback([{ target: plot, contentRect: { height: 400 } }])));
      /* a preview arrives: each head wraps to two rows (30 px); only the heads report */
      for (const head of heads) Object.defineProperty(head, "offsetHeight", { configurable: true, value: 30 });
      act(() => callbacks.forEach((callback) => callback(heads.map((head) => ({ target: head, contentRect: { height: 30 } })))));
      const chrome = 30 * heads.length + Math.max(0, heads.length - 1) * 4 + 4 * heads.length;
      const fit = fitPaneHeights(scene.panes, 400, chrome);
      expect(plot.getAttribute("data-chart-fit")).toBe("fit");
      expect([...plot.querySelectorAll<SVGElement>(".an-cs-svg")].map((svg) => svg.style.height)).toEqual(scene.panes.map((pane) => `${fit.heights[pane.pane_id]}px`));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
