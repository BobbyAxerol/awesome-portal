/**
 * S12-P11 (DX-349 draft) · screen 04 · the batch composer declares an exact reuse per node (A2 §9.6, §10; QE-T033,
 * QE-T034, QE-T041). Each node of the config × window grid has one choice: a new run (default), one of the runs the
 * Run Library lists for that config's alpha (`GET /api/v1/quantbt/runs?alpha=…&status=COMPLETED`, the server's list),
 * or a typed run id. Route 4 judges the reuse; its answer per declared node (outcome, reason code, both requested-spec
 * digests for a near match) is shown verbatim under the composer.
 * [UI_FIXTURE lane: fetch stubs] — fixture evidence, never a real-lane receipt.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeExperimentDetail, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { verifyPath } from "../routes";
import { probeSources } from "../state/verify";
import { batchSpecOfComposer, composerIssues, composerReuseLines, emptyComposer, REUSE_TYPED, type BatchComposerInputs } from "../state/verifyBatchComposer";
import { json, listPage, r3Sources, s5ApprovedDetail, s5Command, s5ReadyDetail, s5ReadyPlan, s5Snapshot, s5Summary, s6Detail, s6PlanOf, s6Snapshot, session, SID, S5_PL, S5_RUN, S5_XPT } from "./fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

const API = "/api/v1/quantbt/ai-native";
const WAIT = { timeout: 2500 };
const VERSION = { alpha_id: "a_sample_imported_rsi", alpha_version_id: "av_sample_imported_rsi_1_0_0", version_label: "1.0.0", lifecycle_state: "DRAFT", source_digest: "6".repeat(64) };
const RUN_LISTED = "rrun_0123456789abcdef0123456789abcdef";
const RUN_OTHER = "rrun_fedcba9876543210fedcba9876543210";

type Body = Record<string, unknown> | undefined;
type Call = { url: string; method: string; body: Body };
let calls: Call[] = [];
const posts = (path: string) => calls.filter((call) => call.method === "POST" && call.url === `${API}${path}`);
const libraryReads = () => calls.filter((call) => call.method === "GET" && call.url.startsWith("/api/v1/quantbt/runs?"));

function libraryItem(runId: string, label: string | null) {
  return {
    run_id: runId,
    display_label: label,
    row_kind: "LOGICAL_RUN",
    status: "COMPLETED",
    binding: { alpha_id: VERSION.alpha_id, alpha_name: "sample", alpha_version_id: VERSION.alpha_version_id, av: "1.0.0", digest: `sha256:${"6".repeat(64)}` },
    created_at_utc_ms: 1_790_000_000_000,
  };
}
const libraryPage = (items: unknown[], hasMore = false) => ({
  schema_version: "research.run-library.v1",
  read_authority: "PORTAL_PERSISTED_RESEARCH",
  items,
  page: { limit: 50, total_rows: items.length, filtered_rows: items.length, next_cursor: null, prev_cursor: null, has_more: hasMore, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
});

interface Server {
  snapshot: SessionSnapshot;
  details: Record<string, AiNativeExperimentDetail>;
  plans: Record<string, AiNativePlanRevision>;
  library: () => Response;
  planOf: (detail: AiNativeExperimentDetail) => AiNativePlanRevision;
}
let server: Server;
const batchDetail = () => s6Detail("batch-ready");
const BATCH_XPT = batchDetail().experiment.experiment_id;

function probeServer(): Server {
  const read = s5Command("admitted");
  return {
    snapshot: s5Snapshot({ approval: "VALID", command: s5Summary(read), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } }),
    details: { [S5_XPT]: s5ApprovedDetail("admitted") },
    plans: { [S5_PL]: s5ReadyPlan() },
    library: () => json(200, libraryPage([libraryItem(RUN_LISTED, "R-P17-001"), libraryItem(RUN_OTHER, null)])),
    planOf: (detail) => s6PlanOf(detail),
  };
}

function serve(state: Server) {
  server = state;
  calls = [];
  const read = s5Command("admitted");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const s = server;
      if (url.startsWith("/api/v1/quantbt/runs?")) return s.library();
      if (url.includes("/snapshot")) return json(200, s.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (method === "POST" && url === `${API}/experiments`) {
        const created = batchDetail().experiment;
        return json(201, { schema_version: "ai_native.experiment_create.v1", experiment: { ...created, head_plan_revision_id: null }, plan_revision: null, replayed: false });
      }
      const compile = /^\/api\/v1\/quantbt\/ai-native\/experiments\/([^/]+)\/plans$/.exec(url);
      if (method === "POST" && compile) {
        const detail = batchDetail();
        const plan = s.planOf(detail);
        s.details[decodeURIComponent(compile[1])] = detail;
        s.plans[plan.plan_revision_id] = plan;
        s.snapshot = s6Snapshot(detail, plan);
        return json(201, plan);
      }
      if (method === "POST") return json(409, { error: { code: "AI_NATIVE_IDEMPOTENCY_CONFLICT", message: "x" }, request_id: "r" });
      if (url.startsWith(`${API}/experiments?`)) return json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [s.details[S5_XPT].experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      const one = /^\/api\/v1\/quantbt\/ai-native\/experiments\/([^/?]+)$/.exec(url);
      if (one) {
        const detail = s.details[decodeURIComponent(one[1])];
        return detail ? json(200, detail) : json(404, { error: { code: "EXPERIMENT_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/plans/`)) {
        const id = decodeURIComponent(url.slice(`${API}/plans/`.length));
        return s.plans[id] ? json(200, s.plans[id]) : json(404, { error: { code: "PLAN_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/commands/`)) return json(200, read, { ETag: read.etag });
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], [VERSION]));
      return json(200, listPage([session()]));
    }),
  );
}

function renderVerify() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[verifyPath(SID)]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openComposer(state: Server): Promise<HTMLElement> {
  serve(state);
  renderVerify();
  await waitFor(() => expect(document.querySelector("[data-verify-card='experiment']")).not.toBeNull(), WAIT);
  fireEvent.click(screen.getByRole("button", { name: "Compose batch plan" }));
  return screen.getByRole("form", { name: "Batch composer" });
}

const type = (form: HTMLElement, label: string, value: string) => fireEvent.change(within(form).getByLabelText(label), { target: { value } });
const check = (form: HTMLElement) => within(form).getByRole("button", { name: "Check batch plan" }) as HTMLButtonElement;
const options = (select: HTMLElement) => [...select.querySelectorAll("option")].map((option) => [(option as HTMLOptionElement).value, option.textContent ?? ""]);

/** Two configs (a, b) on one window set w1, one registered source, baseline a; no reuse chosen yet. */
async function fillGrid(form: HTMLElement) {
  type(form, "question", "Does fast 8 beat fast 10?");
  type(form, "dataset_id", "crypto-binance-1m");
  type(form, "symbol", "BTCUSDT");
  type(form, "timeframe", "1h");
  type(form, "random seed", "7");
  type(form, "window set 1 key", "w1");
  ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"].forEach((bound, index) => type(form, `window w1 ${bound}`, ["2026-05-01", "2026-06-01", "2026-07-01", "2026-07-15"][index]));
  type(form, "config 1 key", "a");
  await waitFor(() => expect(within(form).getByLabelText("config a source").querySelectorAll("option").length).toBeGreaterThan(1), WAIT);
  const value = (within(form).getByLabelText("config a source").querySelectorAll("option")[1] as HTMLOptionElement).value;
  fireEvent.change(within(form).getByLabelText("config a source"), { target: { value } });
  type(form, "config 2 key", "b");
  fireEvent.change(within(form).getByLabelText("config b source"), { target: { value } });
  fireEvent.change(within(form).getByLabelText("baseline config"), { target: { value: "a" } });
}

/* ------------------------------------------------------------- state rules */

describe("S12-P11 · per-node reuse choice (state)", () => {
  const rows = probeSources(r3Sources([], [VERSION]));
  const typed = (reuse: BatchComposerInputs["reuse"]): BatchComposerInputs => ({
    ...emptyComposer(),
    question: "q",
    dataset_id: "crypto-binance-1m",
    symbol: "BTCUSDT",
    timeframe: "1h",
    seed: "7",
    windowSets: [{ id: "w-a", key: "w1", bounds: ["2026-05-01", "2026-06-01", "2026-07-01", "2026-07-15"] }, { id: "w-b", key: "w2", bounds: ["2026-06-01", "2026-07-01", "2026-08-01", "2026-08-14"] }],
    configs: [
      { id: "c-a", key: "a", label: "", source: rows[0].key, pins: [] },
      { id: "c-b", key: "b", label: "", source: rows[0].key, pins: [] },
    ],
    baseline: "a",
    reuse,
  });

  it("starts with no reuse; a pick or a typed id becomes one declaration per node in grid order; a node out of the grid is never sent", () => {
    expect(emptyComposer().reuse).toEqual({});
    expect(batchSpecOfComposer(typed({}), rows).reuse).toEqual([]);
    const value = typed({ "b.w2": { pick: REUSE_TYPED, typed: ` ${RUN_OTHER} ` }, "a.w1": { pick: RUN_LISTED, typed: "" }, "a.w2": { pick: "", typed: "ignored" }, "z.w9": { pick: RUN_LISTED, typed: "" } });
    expect(composerIssues(value, rows)).toEqual([]);
    expect(batchSpecOfComposer(value, rows).reuse).toEqual([{ node_key: "a.w1", run_id: RUN_LISTED }, { node_key: "b.w2", run_id: RUN_OTHER }]);
  });

  it("a typed choice with no id is reported (nothing sent until it is typed)", () => {
    expect(composerIssues(typed({ "b.w1": { pick: REUSE_TYPED, typed: "  " } }), rows).map((issue) => `${issue.field} ${issue.reason_code}`)).toEqual(["reuse.b.w1.run_id REUSE_RUN_REQUIRED"]);
  });

  it("says the compile's answer per declared reuse verbatim: VERIFIED → reused, NOT_EXACT → the reason code and both requested-spec digests", () => {
    const ready = s6PlanOf(batchDetail());
    expect(composerReuseLines(ready).map((row) => row.line)).toEqual([
      "a.w2 · rrun_22222222222222222222222222222222 · VERIFIED · run COMPLETED · reused · no new run",
      "a.w3 · rrun_33333333333333333333333333333333 · VERIFIED · run COMPLETED · reused · no new run",
    ]);
    const near = notExactPlan();
    const lines = composerReuseLines(near);
    expect(lines[0]).toEqual({
      node: "a.w2",
      verified: false,
      line: `a.w2 · rrun_22222222222222222222222222222222 · NOT_EXACT · REUSE_NOT_EXACT · run COMPLETED · run spec ${"f".repeat(64)} · node spec 00ce139d30e865a3207666a17400477a054f1b3fbeb957b9147ba0a45a5a5d99`,
    });
  });
});

/** The batch-ready plan answered INCOMPLETE: a.w2's declared run has another requested spec (route 4 puts REUSE_NOT_EXACT in missing). */
function notExactPlan(): AiNativePlanRevision {
  const plan = s6PlanOf(batchDetail());
  return {
    ...plan,
    compilation_status: "INCOMPLETE",
    execution_manifest_digest: null,
    missing: [{ field_path: ["nodes", "a.w2", "reuse"], reason_code: "REUSE_NOT_EXACT" }],
    nodes: plan.nodes.map((node) =>
      node.node_key === "a.w2" && node.reuse
        ? { ...node, reuse: { ...node.reuse, verification: { ...node.reuse.verification, outcome: "NOT_EXACT", native: { ...node.reuse.verification.native, requested_spec_digest: "f".repeat(64) } } } }
        : node,
    ),
  } as AiNativePlanRevision;
}

/* -------------------------------------------------------------------- 04 UI */

describe("S12-P11 · per-node reuse choice on 04", () => {
  it("each node offers a new run (default), the Run Library's completed runs of its config's alpha, or a typed id; the pick is what route 4 receives", async () => {
    const form = await openComposer(probeServer());
    await fillGrid(form);
    /* One Run Library read for the picked alpha, with the published filters only. */
    await waitFor(() => expect(libraryReads().length).toBeGreaterThan(0), WAIT);
    const url = new URL(libraryReads()[0].url, "http://x");
    expect(url.searchParams.getAll("alpha")).toEqual([VERSION.alpha_id]);
    expect(url.searchParams.getAll("status")).toEqual(["COMPLETED"]);
    expect(url.searchParams.get("workspace_id")).toBe("ws1");
    expect(within(form).queryByRole("button", { name: "Add reuse" })).toBeNull();
    const select = within(form).getByLabelText("reuse run for node a.w1") as HTMLSelectElement;
    expect(select.value).toBe("");
    await waitFor(() => expect(options(select).map(([value]) => value)).toEqual(["", RUN_LISTED, RUN_OTHER, REUSE_TYPED]), WAIT);
    expect(options(select)[0][1]).toBe("new run · no reuse");
    expect(options(select)[1][1]).toContain(`${RUN_LISTED} · R-P17-001 · COMPLETED · ${VERSION.alpha_version_id}`);
    expect(options(select)[2][1]).toContain(`${RUN_OTHER} · no label · COMPLETED`);
    expect(within(form).getByLabelText("reuse run for node b.w1")).toBeTruthy();
    fireEvent.change(select, { target: { value: RUN_LISTED } });
    expect(within(form).queryByLabelText("reuse run id for node a.w1")).toBeNull();
    fireEvent.click(check(form));
    await waitFor(() => expect(posts(`/experiments/${BATCH_XPT}/plans`)).toHaveLength(1), WAIT);
    expect((posts(`/experiments/${BATCH_XPT}/plans`)[0].body as { spec: { reuse: unknown } }).spec.reuse).toEqual([{ node_key: "a.w1", run_id: RUN_LISTED }]);
    /* The server's answer per declared reuse (here the sample plan's two VERIFIED reuses), and its budget, verbatim. */
    await waitFor(() => expect(form.querySelectorAll("[data-batch-composer-reuse] li")).toHaveLength(2), WAIT);
    expect(form.querySelector("[data-reuse-node='a.w2']")?.textContent).toBe("a.w2 · rrun_22222222222222222222222222222222 · VERIFIED · run COMPLETED · reused · no new run");
    expect(form.querySelector("[data-batch-composer-status]")?.textContent).toContain("READY_TO_APPROVE");
    expect(form.querySelector("[data-batch-composer-status]")?.textContent).toContain("2 reused");
  });

  it("a near match answers INCOMPLETE with REUSE_NOT_EXACT and both digests under the composer and on the plan card; nothing is approvable", async () => {
    const state = probeServer();
    state.planOf = () => notExactPlan();
    const form = await openComposer(state);
    await fillGrid(form);
    await waitFor(() => expect(options(within(form).getByLabelText("reuse run for node b.w1")).length).toBe(4), WAIT);
    fireEvent.change(within(form).getByLabelText("reuse run for node b.w1"), { target: { value: RUN_LISTED } });
    fireEvent.click(check(form));
    await waitFor(() => expect(form.querySelector("[data-reuse-node='a.w2']")?.textContent).toContain("NOT_EXACT · REUSE_NOT_EXACT"), WAIT);
    expect(form.querySelector("[data-reuse-node='a.w2']")?.getAttribute("data-reuse-verified")).toBe("false");
    expect(form.querySelector("[data-reuse-node='a.w2']")?.textContent).toContain(`run spec ${"f".repeat(64)}`);
    expect(form.querySelector("[data-batch-composer-status]")?.textContent).toContain("INCOMPLETE");
    await waitFor(() => expect(document.querySelector("[data-verify-card='experiment']")?.textContent).toContain("nodes.a.w2.reuse · REUSE_NOT_EXACT"), WAIT);
  });

  it("a refused Run Library read is said verbatim; the person types a run id and the server judges it", async () => {
    const state = probeServer();
    state.library = () => json(503, { error: { code: "RESEARCH_RUN_LIBRARY_UNAVAILABLE", message: "run library read is unavailable" }, request_id: "r" });
    const form = await openComposer(state);
    await fillGrid(form);
    await waitFor(() => expect(form.querySelector("[data-batch-reuse='a.w1'] [data-reuse-note]")?.textContent).toContain("Run Library · not read · 503 RESEARCH_RUN_LIBRARY_UNAVAILABLE"), WAIT);
    const select = within(form).getByLabelText("reuse run for node a.w1") as HTMLSelectElement;
    expect(options(select).map(([value]) => value)).toEqual(["", REUSE_TYPED]);
    fireEvent.change(select, { target: { value: REUSE_TYPED } });
    expect(check(form).disabled).toBe(true);
    type(form, "reuse run id for node a.w1", ` ${S5_RUN} `);
    /* The typed field still suggests the runs this screen lists (the probe's admitted run). */
    const list = within(form).getByLabelText("reuse run id for node a.w1").getAttribute("list");
    expect([...document.querySelectorAll(`datalist#${list} option`)].map((option) => (option as HTMLOptionElement).value)).toContain(S5_RUN);
    expect(check(form).disabled).toBe(false);
    fireEvent.click(check(form));
    await waitFor(() => expect(posts(`/experiments/${BATCH_XPT}/plans`)).toHaveLength(1), WAIT);
    expect((posts(`/experiments/${BATCH_XPT}/plans`)[0].body as { spec: { reuse: unknown } }).spec.reuse).toEqual([{ node_key: "a.w1", run_id: S5_RUN }]);
  });
});

/* ------------------------------------------------- QE-T026: the approve row's cost */

/** A READY_TO_APPROVE probe, nothing approved; the approve row carries `cost` (or none). */
function reviewServer(cost: string | null | undefined): Server {
  const state = probeServer();
  state.snapshot = s5Snapshot({ approve: cost === undefined ? {} : { cost_summary: cost } });
  state.details = { [S5_XPT]: s5ReadyDetail() };
  return state;
}

const costRow = () => {
  const row = [...document.querySelectorAll("[data-verify-card='experiment'] .an-kv")].find((item) => item.querySelector(".k")?.textContent === "cost");
  return row ? (row.querySelector(".v") as HTMLElement) : null;
};

describe("S12-P11 · QE-T026 · the approve row's cost on the Experiment card before Approve", () => {
  it("shows the server's cost summary verbatim (allowance and run budget) while nothing is approved", async () => {
    const cost = "1 new QuantBT run · p17.imported-signal-notional.v1 · probe allowance 0 of 3 · run budget 0 reserved + 0 charged of 8";
    serve(reviewServer(cost));
    renderVerify();
    await waitFor(() => expect(costRow()?.textContent).toBe(cost), WAIT);
    expect(costRow()?.className).not.toContain("absent");
  });

  it("an approve row without a cost summary is a typed absence, never a zero", async () => {
    serve(reviewServer(null));
    renderVerify();
    await waitFor(() => expect(costRow()?.textContent).toBe("NOT_PUBLISHED · the approve row carries no cost summary"), WAIT);
    expect(costRow()?.className).toContain("absent");
  });

  it("once approved the card no longer shows an approve cost", async () => {
    serve(probeServer());
    renderVerify();
    await waitFor(() => expect(document.querySelector("[data-verify-card='experiment']")).not.toBeNull(), WAIT);
    await waitFor(() => expect(document.querySelector("[data-verify-card='experiment']")?.textContent).toContain("approved"), WAIT);
    expect(costRow()).toBeNull();
  });
});
