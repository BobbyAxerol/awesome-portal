/**
 * S12-P10 · screen 04 Verify with QuantBT — the batch composer (A2 §9.6, QE-J06, QE-T041).
 *
 * Without a model the person prepares a `FIXED_WINDOW_BATCH` plan on 04 from real inputs: shared data, seed,
 * window sets, configs (registered source + pins each), the baseline, optional reuse declarations; `Check batch
 * plan` creates the composer's experiment (once) and compiles the plan through route 4, then 04 reads that
 * experiment with the existing batch UI. Required inputs start empty; the grid count is a local preview; the
 * button follows the experiments.prepare row; refusals verbatim.
 * [UI_FIXTURE lane: fetch stubs] — fixture evidence, never a real-lane receipt.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeExperimentDetail, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { verifyPath } from "../routes";
import { PREPARE_NOT_OFFERED } from "../screens/VerifyProbe";
import { probeSources } from "../state/verify";
import { batchSpecOfComposer, composerIssues, composerPreview, emptyComposer, REUSE_TYPED, type BatchComposerInputs } from "../state/verifyBatchComposer";
import {
  json,
  listPage,
  r3Sources,
  s5ApprovedDetail,
  s5Command,
  s5Snapshot,
  s5Summary,
  s5ReadyPlan,
  s6Detail,
  s6PlanOf,
  s6Snapshot,
  session,
  SID,
  S5_PL,
  S5_RUN,
  S5_XPT,
} from "./fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

const API = "/api/v1/quantbt/ai-native";
const WAIT = { timeout: 2500 };
const VERSION = { alpha_id: "a_sample_imported_rsi", alpha_version_id: "av_sample_imported_rsi_1_0_0", version_label: "1.0.0", lifecycle_state: "DRAFT", source_digest: "6".repeat(64) };
const SOURCE = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: VERSION.alpha_id, alpha_version_id: VERSION.alpha_version_id, digest: `sha256:${"6".repeat(64)}` } as const;

type Body = Record<string, unknown> | undefined;
type Call = { url: string; method: string; body: Body };
let calls: Call[] = [];
const posts = (path: string) => calls.filter((call) => call.method === "POST" && call.url === `${API}${path}`);
const sourceReads = () => calls.filter((call) => call.method === "GET" && call.url.startsWith(`${API}/authoring/sources`));

/* ------------------------------------------------------------------ server */

interface Server {
  snapshot: SessionSnapshot;
  details: Record<string, AiNativeExperimentDetail>;
  plans: Record<string, AiNativePlanRevision>;
  onCreate: (body: Body) => Response;
  onCompile: (experimentId: string, body: Body) => Response;
}
let server: Server;

/* The batch the server compiles: the S6 batch-ready sample (its experiment is the one route 1 creates). */
const batchDetail = () => s6Detail("batch-ready");
const BATCH_XPT = batchDetail().experiment.experiment_id;

/** The probe a person already ran (QE-J06 baseline): approved, run admitted; then route 1 / route 4 answer the batch. */
function probeServer(options: { prepare?: boolean } = {}): Server {
  const read = s5Command("admitted");
  const state: Server = {
    snapshot: s5Snapshot({ approval: "VALID", command: s5Summary(read), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" }, prepare: options.prepare }),
    details: { [S5_XPT]: s5ApprovedDetail("admitted") },
    plans: { [S5_PL]: s5ReadyPlan() },
    onCreate: () => {
      const created = batchDetail().experiment;
      return json(201, { schema_version: "ai_native.experiment_create.v1", experiment: { ...created, head_plan_revision_id: null }, plan_revision: null, replayed: false });
    },
    onCompile: (experimentId) => {
      const detail = batchDetail();
      const plan = s6PlanOf(detail);
      state.details[experimentId] = detail;
      state.plans[plan.plan_revision_id] = plan;
      state.snapshot = s6Snapshot(detail, plan);
      return json(201, plan);
    },
  };
  return state;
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
      /* S12-P11: the composer's Run Library read (no completed run listed here; the reuse is typed). */
      if (url.startsWith("/api/v1/quantbt/runs?")) return json(200, { schema_version: "research.run-library.v1", read_authority: "PORTAL_PERSISTED_RESEARCH", items: [], page: { limit: 50, total_rows: 0, filtered_rows: 0, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" } });
      if (url.includes("/snapshot")) return json(200, s.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (method === "POST" && url === `${API}/experiments`) return s.onCreate(body);
      const compile = /^\/api\/v1\/quantbt\/ai-native\/experiments\/([^/]+)\/plans$/.exec(url);
      if (method === "POST" && compile) return s.onCompile(decodeURIComponent(compile[1]), body);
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

const cardReady = () => expect(document.querySelector("[data-verify-card='experiment']")).not.toBeNull();

async function openComposer(state: Server): Promise<HTMLElement> {
  serve(state);
  renderVerify();
  await waitFor(cardReady, WAIT);
  const toggle = screen.getByRole("button", { name: "Compose batch plan" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  return screen.getByRole("form", { name: "Batch composer" });
}

const type = (form: HTMLElement, label: string, value: string) => fireEvent.change(within(form).getByLabelText(label), { target: { value } });
const check = (form: HTMLElement) => within(form).getByRole("button", { name: "Check batch plan" }) as HTMLButtonElement;
const reasonOf = (form: HTMLElement) => form.querySelector("[data-batch-composer-actions] [data-reason]")?.textContent ?? "";

const W1 = ["2026-05-01", "2026-06-01", "2026-07-01", "2026-07-15"];
const W2 = ["2026-06-01", "2026-07-01", "2026-08-01", "2026-08-14"];
const BOUNDS = ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"];

/** The QE-J06 batch typed by hand: a × {w1, w2}, b × {w1, w2}, baseline a, a.w1 reusing the baseline run. */
async function fillBatch(form: HTMLElement) {
  type(form, "question", "Does fast 8 beat fast 10 on two windows?");
  type(form, "dataset_id", "crypto-binance-1m");
  type(form, "symbol", "BTCUSDT");
  type(form, "timeframe", "1h");
  type(form, "random seed", "7");
  type(form, "window set 1 key", "w1");
  BOUNDS.forEach((bound, index) => type(form, `window w1 ${bound}`, W1[index]));
  fireEvent.click(within(form).getByRole("button", { name: "Add window set" }));
  type(form, "window set 2 key", "w2");
  BOUNDS.forEach((bound, index) => type(form, `window w2 ${bound}`, W2[index]));
  type(form, "config 1 key", "a");
  type(form, "config 1 label", "baseline fast 10");
  await waitFor(() => expect(within(form).getByLabelText("config a source").querySelectorAll("option").length).toBeGreaterThan(1), WAIT);
  const value = (within(form).getByLabelText("config a source").querySelectorAll("option")[1] as HTMLOptionElement).value;
  fireEvent.change(within(form).getByLabelText("config a source"), { target: { value } });
  fireEvent.click(within(form).getByRole("button", { name: "Add pin to config a" }));
  type(form, "config a pin 1 name", "fast");
  type(form, "config a pin 1 value", "10");
  fireEvent.click(within(form).getByRole("button", { name: "Add pin to config a" }));
  type(form, "config a pin 2 name", "gate");
  type(form, "config a pin 2 value", "0.002");
  type(form, "config 2 key", "b");
  fireEvent.change(within(form).getByLabelText("config b source"), { target: { value } });
  fireEvent.click(within(form).getByRole("button", { name: "Add pin to config b" }));
  type(form, "config b pin 1 name", "fast");
  type(form, "config b pin 1 value", "8");
  fireEvent.change(within(form).getByLabelText("baseline config"), { target: { value: "a" } });
  /* S12-P11: the reuse is one choice per node; here the person types the run id (the Run Library lists none in this stub). */
  fireEvent.change(within(form).getByLabelText("reuse run for node a.w1"), { target: { value: REUSE_TYPED } });
  type(form, "reuse run id for node a.w1", S5_RUN);
}

const WINDOWS = (b: string[]) => ({ is: { start: b[0], end_exclusive: b[1] }, oos: { start: b[1], end_exclusive: b[2] }, holdout: { start: b[2], end_exclusive: b[3] } });
const EXPECTED_SPEC = {
  kind: "FIXED_WINDOW_BATCH",
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  random_seed: 7,
  window_sets: [{ window_key: "w1", windows: WINDOWS(W1) }, { window_key: "w2", windows: WINDOWS(W2) }],
  baseline_config_key: "a",
  configs: [
    { config_key: "a", source: SOURCE, pins: { fast: 10, gate: { decimal: "0.002" } }, label: "baseline fast 10" },
    { config_key: "b", source: SOURCE, pins: { fast: 8 }, label: null },
  ],
  reuse: [{ node_key: "a.w1", run_id: S5_RUN }],
  dispatch_order: null,
  derive_from: null,
};

/* ------------------------------------------------------------- state rules */

describe("S12-P10 · batch composer inputs (state)", () => {
  const rows = probeSources(r3Sources([], [VERSION]));
  function typed(): BatchComposerInputs {
    const base = emptyComposer();
    return {
      ...base,
      question: "q",
      dataset_id: "crypto-binance-1m",
      symbol: "BTCUSDT",
      timeframe: "1h",
      seed: "7",
      windowSets: [{ id: "w-a", key: "w1", bounds: ["2026-05-01", "2026-06-01", "2026-07-01", "2026-07-15"] }],
      configs: [
        { id: "c-a", key: "a", label: "", source: rows[0].key, pins: [{ id: "p-a", name: "fast", value: "10" }] },
        { id: "c-b", key: "b", label: "", source: rows[0].key, pins: [{ id: "p-b", name: "fast", value: "8" }] },
      ],
      baseline: "a",
      reuse: {},
    };
  }

  it("starts empty: one window set, two configs, nothing typed, every required input reported", () => {
    const empty = emptyComposer();
    expect(empty.windowSets).toHaveLength(1);
    expect(empty.configs).toHaveLength(2);
    expect([empty.question, empty.dataset_id, empty.symbol, empty.timeframe, empty.seed, empty.baseline]).toEqual(["", "", "", "", "", ""]);
    expect(empty.windowSets[0].key).toBe("");
    expect(empty.windowSets[0].bounds).toEqual(["", "", "", ""]);
    expect(empty.configs.map((config) => [config.key, config.source, config.pins.length])).toEqual([["", "", 0], ["", "", 0]]);
    const fields = composerIssues(empty, rows).map((issue) => `${issue.field} ${issue.reason_code}`);
    expect(fields).toEqual(expect.arrayContaining([
      "question QUESTION_REQUIRED",
      "data.dataset_id PROBE_DATA_REQUIRED",
      "random_seed ALPHA_RANDOM_SEED_REQUIRED",
      "window_sets.1.window_key BATCH_KEY_INVALID",
      "configs.1.config_key BATCH_KEY_INVALID",
      "configs.2.source BATCH_SOURCE_REQUIRED",
      "baseline_config_key BATCH_BASELINE_REQUIRED",
    ]));
    expect(composerIssues(typed(), rows)).toEqual([]);
  });

  it("mirrors the compiler: repeated keys, a baseline outside the configs, a typed reuse with no run id, a bad window, a bad pin name", () => {
    const value = typed();
    const bad: BatchComposerInputs = {
      ...value,
      windowSets: [...value.windowSets, { id: "w-b", key: "w1", bounds: ["2026-06-01", "2026-05-01", "2026-07-01", "2026-07-15"] }],
      configs: [value.configs[0], { ...value.configs[1], key: "a", pins: [{ id: "p-x", name: "9fast", value: "1" }] }],
      baseline: "z",
      reuse: { "a.w1": { pick: REUSE_TYPED, typed: "" } },
    };
    const fields = composerIssues(bad, rows).map((issue) => `${issue.field} ${issue.reason_code}`);
    expect(fields).toEqual(expect.arrayContaining([
      "window_sets.2.window_key BATCH_KEY_REPEATED",
      "configs.2.config_key BATCH_KEY_REPEATED",
      "configs.2.pins.1.name PIN_NAME_INVALID",
      "baseline_config_key BATCH_BASELINE_REQUIRED",
      "reuse.a.w1.run_id REUSE_RUN_REQUIRED",
      "window_sets.w1.windows.is PROBE_WINDOW_EMPTY",
    ]));
  });

  it("builds the exact route 4 spec (pins typed like the probe's, an empty label null, no order, no derivation)", () => {
    const value = { ...typed(), configs: [{ ...typed().configs[0], label: " baseline " }, typed().configs[1]], reuse: { "a.w1": { pick: REUSE_TYPED, typed: ` ${S5_RUN} ` } } };
    expect(batchSpecOfComposer(value, rows)).toEqual({
      kind: "FIXED_WINDOW_BATCH",
      data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
      random_seed: 7,
      window_sets: [{ window_key: "w1", windows: WINDOWS(W1) }],
      baseline_config_key: "a",
      configs: [
        { config_key: "a", source: SOURCE, pins: { fast: 10 }, label: "baseline" },
        { config_key: "b", source: SOURCE, pins: { fast: 8 }, label: null },
      ],
      reuse: [{ node_key: "a.w1", run_id: S5_RUN }],
      dispatch_order: null,
      derive_from: null,
    });
  });

  it("the grid count is a local preview and says so", () => {
    expect(composerPreview(typed())).toBe("preview · 2 configs × 1 window set = 2 nodes · counted here from your keys · the compiled plan's budget is the count");
    expect(composerPreview(emptyComposer())).toBe("preview · no keys typed yet · the compiled plan's budget is the count");
  });
});

/* -------------------------------------------------------------------- 04 UI */

describe("S12-P10 · batch composer on 04", () => {
  it("opens on demand with every required input empty and the registered sources read; Check batch plan explains why it waits and sends nothing", async () => {
    serve(probeServer());
    renderVerify();
    await waitFor(cardReady, WAIT);
    expect(screen.queryByRole("form", { name: "Batch composer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Compose batch plan" }));
    const form = screen.getByRole("form", { name: "Batch composer" });
    expect(form.hasAttribute("data-batch-composer")).toBe(true);
    await waitFor(() => expect(within(form).getByLabelText("config 1 source").querySelectorAll("option")).toHaveLength(2), WAIT);
    expect(sourceReads().length).toBeGreaterThan(0);
    for (const label of ["question", "dataset_id", "symbol", "timeframe", "random seed", "window set 1 key", "window set 1 IS start", "config 1 key", "config 1 label", "config 2 key"]) {
      expect((within(form).getByLabelText(label) as HTMLInputElement).value).toBe("");
    }
    expect((within(form).getByLabelText("baseline config") as HTMLSelectElement).value).toBe("");
    expect((within(form).getByLabelText("config 1 source") as HTMLSelectElement).value).toBe("");
    expect(check(form).disabled).toBe(true);
    expect(reasonOf(form)).toContain("question · QUESTION_REQUIRED");
    fireEvent.click(check(form));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("QE-J06 by hand: preview label, one create + one compile (double click), the exact spec, then 04 reads the compiled batch with its node table", async () => {
    const form = await openComposer(probeServer());
    await fillBatch(form);
    expect(form.querySelector("[data-batch-preview]")?.textContent).toBe("preview · 2 configs × 2 window sets = 4 nodes · counted here from your keys · the compiled plan's budget is the count");
    /* The run id field offers the runs this screen already lists (the probe's admitted run). */
    const list = within(form).getByLabelText("reuse run id for node a.w1").getAttribute("list");
    expect([...document.querySelectorAll(`datalist#${list} option`)].map((option) => (option as HTMLOptionElement).value)).toContain(S5_RUN);
    expect(check(form).disabled).toBe(false);
    fireEvent.click(check(form));
    fireEvent.click(check(form));
    await waitFor(() => expect(posts(`/experiments/${BATCH_XPT}/plans`)).toHaveLength(1), WAIT);
    expect(posts("/experiments")).toHaveLength(1);
    const created = posts("/experiments")[0].body as Record<string, unknown>;
    expect(created).toMatchObject({ session_id: SID, question: "Does fast 8 beat fast 10 on two windows?" });
    expect(typeof created.idempotency_key).toBe("string");
    expect("spec" in created).toBe(false);
    const compiled = posts(`/experiments/${BATCH_XPT}/plans`)[0].body as Record<string, unknown>;
    expect(compiled.expected_head_plan_revision_id).toBeNull();
    expect(compiled.spec).toEqual(EXPECTED_SPEC);
    expect(typeof compiled.idempotency_key).toBe("string");
    /* 04 now reads the composer's experiment: the existing batch UI (node table, Approve batch) from the server's answer. */
    await waitFor(() => expect(document.querySelector("[data-batch-nodes]")).not.toBeNull(), WAIT);
    await waitFor(() => expect((document.querySelector("[data-header-cta] button") as HTMLButtonElement).textContent).toBe("Approve batch"), WAIT);
    const plan = s6PlanOf(batchDetail());
    expect(form.querySelector("[data-batch-composer-status]")?.textContent).toContain(`${plan.plan_revision_id} · rev ${plan.seq} · READY_TO_APPROVE`);
    expect(form.querySelector("[data-batch-composer-status]")?.textContent).toContain(`${plan.budget.reused_runs} reused`);
    expect(posts("/experiments")).toHaveLength(1);
  });

  it("a refused compile is shown verbatim (code + server message); the next check compiles on the same experiment, never a second create", async () => {
    const state = probeServer();
    const ready = state.onCompile;
    let refuse = true;
    state.onCompile = (id, body) => (refuse ? json(422, { error: { code: "PROBE_PINS_INVALID", message: "pin gate is not declared by this alpha" }, request_id: "r" }) : ready(id, body));
    const form = await openComposer(state);
    await fillBatch(form);
    fireEvent.click(check(form));
    await waitFor(() => expect(within(form).getByRole("alert").textContent).toBe("Check batch plan · not done · 422 PROBE_PINS_INVALID · pin gate is not declared by this alpha"), WAIT);
    expect(check(form).disabled).toBe(false);
    /* The screen still reads the probe; nothing optimistic. */
    expect(document.querySelector("[data-batch-nodes]")).toBeNull();
    refuse = false;
    fireEvent.click(check(form));
    await waitFor(() => expect(posts(`/experiments/${BATCH_XPT}/plans`)).toHaveLength(2), WAIT);
    expect(posts("/experiments")).toHaveLength(1);
    await waitFor(() => expect(document.querySelector("[data-batch-nodes]")).not.toBeNull(), WAIT);
    expect(within(form).queryByRole("alert")).toBeNull();
  });

  it("follows the experiments.prepare row: absent → disabled with the typed reason, nothing sent even when filled", async () => {
    const form = await openComposer(probeServer({ prepare: false }));
    expect(check(form).disabled).toBe(true);
    expect(reasonOf(form)).toContain(PREPARE_NOT_OFFERED);
    await fillBatch(form);
    expect(check(form).disabled).toBe(true);
    fireEvent.click(check(form));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("adds and removes window sets and configs (two at least, three at most); reuse is one choice per node (S12-P11)", async () => {
    const form = await openComposer(probeServer());
    expect(within(form).queryByRole("button", { name: "Remove config 2" })).toBeNull();
    expect(within(form).queryByRole("button", { name: "Remove window set 1" })).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Add config" }));
    expect(within(form).getByLabelText("config 3 key")).toBeTruthy();
    expect((within(form).getByRole("button", { name: "Add config" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: "Remove config 3" }));
    expect(within(form).queryByLabelText("config 3 key")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Add window set" }));
    fireEvent.click(within(form).getByRole("button", { name: "Add window set" }));
    expect((within(form).getByRole("button", { name: "Add window set" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: "Remove window set 3" }));
    expect(within(form).queryByLabelText("window set 3 key")).toBeNull();
    expect(within(form).queryByRole("button", { name: "Add reuse" })).toBeNull();
  });
});
