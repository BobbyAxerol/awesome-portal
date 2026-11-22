/**
 * S11-B5 · screen 04 Verify with QuantBT and the 05 Retry review / prepare
 * rows: the consented continuation of a finite approved batch (BR-76), the
 * person's plan inputs behind a human-only READY plan (BR-71 / F8-01), the
 * stranded intent words (F8-10) and the F5-27 reasons, as server payloads.
 *
 * The continuation rows and the `continuation` field are the S11-B5 contract
 * (`aiNativeExperimentContinuationV1`, route 12 `continuation_id`); every
 * other payload is the S5 / S6 samples the 04 suites already use.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { ActionAffordance, AiNativeBatchContinuation, AiNativeCommandRead, AiNativeExperimentDetail, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { verifyPath } from "../routes";
import { PREPARE_REASON, RETRY_REVIEW_REASON } from "../screens/ReadResults";
import { VERIFY_TIMING } from "../state/verify";
import {
  autoReconcileAllowed,
  CONTINUATION_TIMING,
  continuationLine,
  continuationStepKey,
  shouldStep,
  stepDelay,
  STRANDED_REASON,
} from "../state/verifyContinuation";
import { boundMs, pinNamesOf, pinValue, planInputIssues, planInputsOf, planInputsReason, probeSpecOfInputs } from "../state/verifyInputs";
// S11-A1
import type { AiNativeBatchSpec } from "../api/types";
import { PROJECTION_NOTE, projectionText, resultRows } from "../state/verify";
import { batchSpecOfWindowSets, windowSetInputsOf, windowSetIssues } from "../state/verifyBatchInputs";
import { recoverDefaultNode } from "../state/verifySelection";
// end S11-A1
import {
  affordance,
  json,
  listPage,
  r3Sources,
  s5ApprovedDetail,
  s5Command,
  s5IncompletePlan,
  s5ReadyDetail,
  s5Snapshot,
  s5Summary,
  S5_CMD,
  S5_XPT,
  s6DispatchResult,
  s6Read,
  s6ReadyPlan,
  s6Snapshot,
  s6WaitingOnReady,
  session,
  SID,
  TID,
} from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const VERIFY = verifyPath(SID);
const READ_WAIT = { timeout: 1500 };

type Body = Record<string, unknown> | undefined;
type Call = { url: string; method: string; body: Body };
let calls: Call[] = [];

interface Server {
  detail: AiNativeExperimentDetail;
  plans: Record<string, AiNativePlanRevision>;
  commands: Record<string, AiNativeCommandRead>;
  snapshot: () => SessionSnapshot;
  post: (path: string, body: Body) => Response | Promise<Response> | undefined;
}
let server: Server;

function serve(state: Server) {
  server = state;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const s = server;
      const xpt = s.detail.experiment.experiment_id;
      if (url.includes("/snapshot")) return json(200, s.snapshot());
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (method === "POST") {
        const answer = await s.post(url.slice(API.length), body);
        return answer ?? json(409, { error: { code: "AI_NATIVE_IDEMPOTENCY_CONFLICT", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/experiments?`)) return json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [s.detail.experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      if (url === `${API}/experiments/${xpt}`) return json(200, s.detail);
      if (url.startsWith(`${API}/plans/`)) {
        const id = decodeURIComponent(url.slice(`${API}/plans/`.length));
        return s.plans[id] ? json(200, s.plans[id]) : json(404, { error: { code: "PLAN_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/commands/`)) {
        const id = decodeURIComponent(url.slice(`${API}/commands/`.length));
        return s.commands[id] ? json(200, s.commands[id], { ETag: s.commands[id].etag }) : json(404, { error: { code: "COMMAND_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], []));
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

async function settle(ms = 150) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));
const control = (name: string) => [...document.querySelectorAll("button")].find((button) => button.textContent === name) as HTMLButtonElement | undefined;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  VERIFY_TIMING.pollFirstMs = 30;
  VERIFY_TIMING.pollMaxMs = 60;
  VERIFY_TIMING.reconcileMs = [20, 20, 20];
  CONTINUATION_TIMING.stepMs = [0, 20, 20, 20, 20];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  VERIFY_TIMING.pollFirstMs = 2000;
  VERIFY_TIMING.pollMaxMs = 10000;
  VERIFY_TIMING.reconcileMs = [2000, 5000, 15000];
  CONTINUATION_TIMING.stepMs = [0, 5_000, 10_000, 20_000, 30_000];
});

/* ------------------------------------------------------------ pure parts */

const CID = "bcn_screencontinueaaaaa";
const continuationOf = (patch: Partial<AiNativeBatchContinuation>, detail: AiNativeExperimentDetail): AiNativeBatchContinuation => ({
  continuation_id: CID, experiment_id: detail.experiment.experiment_id, approval_id: detail.approvals[0]?.approval_id ?? null,
  plan_revision_id: detail.experiment.head_plan_revision_id, seq: 1, state: "ACTIVE", reason_code: null, next_node_id: null, started_at_utc_ms: 1, stopped_at_utc_ms: null, ...patch,
});

describe("S11-B5 · continuation and plan-input selectors (pure)", () => {
  it("steps only on the server's ACTIVE with a next node and route 12 enabled; one key per (continuation, node); waits 0 → 30 s", () => {
    const active = { continuation_id: CID, next_node_id: "nod_screennextaaaaaaaaaa", state: "ACTIVE" } as AiNativeBatchContinuation;
    expect(continuationStepKey(active)).toBe(`continue:${CID}:nod_screennextaaaaaaaaaa`);
    expect(shouldStep(active, true)).toBe(true);
    expect(shouldStep(active, false)).toBe(false);
    for (const state of ["NONE", "HELD", "STOPPED", "DONE"] as const) expect(shouldStep({ ...active, state }, true), state).toBe(false);
    expect(shouldStep({ ...active, next_node_id: null }, true)).toBe(false);
    expect(shouldStep(null, true)).toBe(false);
    CONTINUATION_TIMING.stepMs = [0, 5_000, 10_000, 20_000, 30_000];
    expect([0, 1, 2, 3, 4, 9].map(stepDelay)).toEqual([0, 5_000, 10_000, 20_000, 30_000, 30_000]);
    expect(continuationLine(undefined)).toBe("continuation NOT_PUBLISHED · batch flag off or no batch plan");
    expect(continuationLine({ ...active, seq: 2, state: "STOPPED", reason_code: "APPROVAL_EXPIRED" })).toBe("continuation STOPPED · seq 2 · APPROVAL_EXPIRED · the approval expired · review the remaining work");
    expect(continuationLine({ ...active, seq: 1 })).toContain("continues while this page is open · one node at a time · stops on any change");
    expect(continuationLine({ ...active, state: "HELD", reason_code: "RECONCILE_REQUIRED" })).toContain("reconcile it; it resumes then");
    expect(autoReconcileAllowed({ reason_code: STRANDED_REASON })).toBe(false);
    expect(autoReconcileAllowed({ reason_code: "DISPATCH_TIMEOUT" })).toBe(true);
  });

  it("plan inputs: the server's window rules, the asked pins first, typed pins, nothing invented", () => {
    const plan = s5IncompletePlan();
    expect(pinNamesOf(plan)[0]).toBe("entry_z");
    const inputs = planInputsOf(plan);
    expect(inputs.bounds).toEqual(["2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z"]);
    expect(inputs.pins.entry_z).toBe("");
    expect(planInputIssues(inputs)).toEqual([{ field: "pins.entry_z", reason_code: "IMPORTED_PARAMETER_PIN_REQUIRED" }]);
    expect(boundMs("2026-06-01")).toBe(Date.UTC(2026, 5, 1));
    for (const bad of ["2026-06-01T00:00:00", "2026-02-30", "2026-6-1"]) expect(boundMs(bad), bad).toBeNull();
    const bad = { ...inputs, pins: { ...inputs.pins, entry_z: "1.5" }, bounds: ["2026-06-01", "2026-06-08", "2026-06-08", "2026-06-07"] as [string, string, string, string] };
    expect(planInputIssues(bad).map((item) => `${item.field}:${item.reason_code}`)).toEqual(["windows.oos:PROBE_WINDOW_EMPTY", "windows.holdout:PROBE_WINDOW_EMPTY"]);
    expect(planInputsReason(planInputIssues({ ...bad, seed: "" }))).toBe("windows.oos · PROBE_WINDOW_EMPTY · windows.holdout · PROBE_WINDOW_EMPTY · random_seed · ALPHA_RANDOM_SEED_REQUIRED");
    expect([pinValue("14"), pinValue("1.5"), pinValue("fast")]).toEqual([14, { decimal: "1.5" }, "fast"]);
    const ready = { ...inputs, pins: { ...inputs.pins, entry_z: "1.5" }, bounds: ["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-17"] as [string, string, string, string] };
    expect(planInputIssues(ready)).toEqual([]);
    expect(probeSpecOfInputs(plan, ready)).toMatchObject({ windows: { is: { start: "2026-06-01", end_exclusive: "2026-06-08" }, oos: { start: "2026-06-08", end_exclusive: "2026-06-15" },
      holdout: { start: "2026-06-15", end_exclusive: "2026-06-17" } }, pins: { entry_z: { decimal: "1.5" } }, random_seed: 7 });
  });
});

/* ------------------------------------------------------- BR-76 on screen */

function batchServer(continuation: (detail: AiNativeExperimentDetail) => AiNativeBatchContinuation, rows: { start: Partial<ActionAffordance>; stop: Partial<ActionAffordance> }) {
  const waiting = s6WaitingOnReady();
  const plan = s6ReadyPlan();
  const detail: AiNativeExperimentDetail = { ...waiting.detail, continuation: continuation(waiting.detail) };
  const state: Server = {
    detail,
    plans: { [plan.plan_revision_id]: plan },
    commands: {},
    snapshot: () => {
      const snap = s6Snapshot(state.detail, plan);
      return { ...snap, available_actions: [...snap.available_actions,
        affordance({ action_id: "experiments.start_continuation", target_ref: plan.plan_revision_id, effect_class: "APPROVE_DISPATCH", approval_requirement: "CONFIRMATION", ...rows.start }),
        affordance({ action_id: "experiments.stop_continuation", target_ref: plan.plan_revision_id, effect_class: "TASK_CONTROL", ...rows.stop })] };
    },
    post: () => undefined,
  };
  return { state, plan, waiting };
}

describe("S11-B5 · BR-76 the page drives the server's ACTIVE continuation", () => {
  it("steps with the continuation id and one key per node, waits on a pacing deferral, stops once the server says DONE", async () => {
    const off = { enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE" as const, reason_detail: "already continuing · ACTIVE" };
    const { state, plan, waiting } = batchServer((detail) => continuationOf({ next_node_id: (detail.head_nodes ?? []).find((node) => node.node_key === "a.w1")!.node_id }, detail), { start: off, stop: {} });
    const aw1 = (waiting.detail.head_nodes ?? []).find((node) => node.node_key === "a.w1")!;
    const sent = { ...(aw1.command as NonNullable<typeof aw1.command>), state: "ADMITTED" as const, seq: 3, run_id: `rrun_${"7".repeat(32)}`, link_verified: true, next_action_ids: [], updated_at_utc_ms: 1790900000200 };
    let dispatches = 0;
    state.post = (path) => {
      if (path !== `/experiments/${waiting.detail.experiment.experiment_id}/dispatch`) return undefined;
      dispatches += 1;
      if (dispatches === 1) return json(409, { error: { code: "DISPATCH_PACING_ACTIVE", message: "another run is active" }, request_id: "r", details: { active_run_ids: [] } });
      state.detail = { ...state.detail, continuation: continuationOf({ state: "DONE", reason_code: "NOTHING_REMAINING", next_node_id: null }, state.detail), etag: "\"s11b5-done\"" };
      state.commands[sent.command_id] = s6Read(sent, waiting.detail.approvals[0], "admitted");
      return json(202, { ...s6DispatchResult(waiting.detail.approvals[0], sent, plan), continuation: state.detail.continuation });
    };
    serve(state);
    renderAt(VERIFY);
    await waitFor(() => expect(posts("/dispatch").length).toBeGreaterThanOrEqual(2), READ_WAIT);
    const [first, second] = posts("/dispatch");
    expect(first.body).toEqual({ plan_revision_id: plan.plan_revision_id, continuation_id: CID, idempotency_key: `continue:${CID}:${aw1.node_id}` });
    expect(second.body).toEqual(first.body);
    await waitFor(() => expect(document.body.textContent).toContain("continuation DONE · seq 1 · NOTHING_REMAINING"), READ_WAIT);
    await settle();
    expect(posts("/dispatch")).toHaveLength(2);
    expect(posts("/continuation")).toHaveLength(0);
    expect(document.querySelector("[data-continuation-does]")?.textContent).toBe("continues while this page is open · one node at a time · stops on any change");
  });

  it("STOPPED / HELD send nothing; Stop continuing and Continue the rest post the action with the expected seq; nothing is shown before the receipt", async () => {
    const { state, plan } = batchServer((detail) => continuationOf({ seq: 2, state: "STOPPED", reason_code: "DISPATCH_PAUSED" }, detail), { start: {}, stop: { enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE" } });
    state.post = (path, body) => {
      if (!path.endsWith("/continuation")) return undefined;
      const next = continuationOf({ seq: 3, state: body?.action === "START" ? "ACTIVE" : "STOPPED", reason_code: body?.action === "START" ? null : "USER_STOPPED" }, state.detail);
      return json(200, { schema_version: "ai_native.batch_continuation.v1", continuation: next, replayed: false });
    };
    serve(state);
    renderAt(VERIFY);
    await waitFor(() => expect(control("Continue the rest")?.disabled).toBe(false), READ_WAIT);
    expect(document.body.textContent).toContain("continuation STOPPED · seq 2 · DISPATCH_PAUSED");
    expect(control("Stop continuing")?.disabled).toBe(true);
    await settle();
    expect(posts("/dispatch")).toHaveLength(0);
    fireEvent.click(control("Continue the rest") as HTMLButtonElement);
    fireEvent.click(control("Continue the rest") as HTMLButtonElement);
    await waitFor(() => expect(posts("/continuation")).toHaveLength(1));
    expect(posts("/continuation")[0].body).toMatchObject({ action: "START", plan_revision_id: plan.plan_revision_id, expected_continuation_seq: 2 });
  });
});

/* ----------------------------------------------------- BR-71 on screen */

describe("S11-B5 · BR-71 the person's plan inputs compile a probe without a model", () => {
  it("INCOMPLETE: the asked pin is typed, the issues gate Check plan, then one compile with the typed windows, pins and seed against the head", async () => {
    const plan = s5IncompletePlan();
    const base = s5ReadyDetail();
    const state: Server = {
      detail: { ...base, experiment: { ...base.experiment, head_plan_revision_id: plan.plan_revision_id } },
      plans: { [plan.plan_revision_id]: plan },
      commands: {},
      snapshot: () => s5Snapshot({ plan, approve: { enabled: false, reason_code: "AI_NATIVE_REASON_PLAN_INCOMPLETE" } }),
      post: (path) => (path === `/experiments/${S5_XPT}/plans` ? json(409, { error: { code: "PLAN_HEAD_CONFLICT", message: "x" }, request_id: "r" }) : undefined),
    };
    serve(state);
    renderAt(VERIFY);
    await waitFor(() => expect(document.querySelector("[data-plan-inputs]")).not.toBeNull(), READ_WAIT);
    const check = () => [...document.querySelectorAll("[data-plan-inputs] button")].find((button) => button.textContent === "Check plan") as HTMLButtonElement;
    expect(check().disabled).toBe(true);
    expect(document.querySelector("[data-plan-inputs]")?.textContent).toContain("pins.entry_z · IMPORTED_PARAMETER_PIN_REQUIRED");
    fireEvent.change(document.querySelector("[data-plan-pin='entry_z']") as HTMLInputElement, { target: { value: "1.5" } });
    fireEvent.change(document.querySelector("[data-plan-bound='3']") as HTMLInputElement, { target: { value: "2026-06-14" } });
    expect(check().disabled).toBe(true);
    expect(document.querySelector("[data-plan-inputs]")?.textContent).toContain("windows.holdout · PROBE_WINDOW_EMPTY");
    fireEvent.change(document.querySelector("[data-plan-bound='3']") as HTMLInputElement, { target: { value: "2026-06-17" } });
    await waitFor(() => expect(check().disabled).toBe(false));
    fireEvent.click(check());
    await waitFor(() => expect(posts("/plans")).toHaveLength(1));
    expect(posts("/plans")[0].body).toMatchObject({ expected_head_plan_revision_id: plan.plan_revision_id,
      spec: { windows: { holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17" } }, pins: { entry_z: { decimal: "1.5" } }, random_seed: 7 } });
    expect(calls.some((call) => call.url.includes("/messages") || call.url.includes("/turns"))).toBe(false);
  });
});

/* ------------------------------------------------------ F8-10 on screen */

describe("S11-B5 · F8-10 a stranded command is never reconciled automatically", () => {
  it("shows the stored reason and the manual Reconcile; no automatic POST", async () => {
    const read = { ...s5Command("unknown"), reason_code: STRANDED_REASON, etag: "\"s11b5-stranded\"" } as AiNativeCommandRead;
    const summary = s5Summary(read);
    const state: Server = {
      detail: { ...s5ApprovedDetail("unknown"), commands: [summary] },
      plans: {},
      commands: { [S5_CMD]: read },
      snapshot: () => s5Snapshot({ approval: "VALID", command: summary, approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } }),
      post: () => undefined,
    };
    const plan = (await import("./fixtures")).s5ReadyPlan();
    state.plans[plan.plan_revision_id] = plan;
    serve(state);
    renderAt(VERIFY);
    await waitFor(() => expect(document.querySelector("[data-stranded]")).not.toBeNull(), READ_WAIT);
    expect(document.querySelector("[data-stranded]")?.textContent).toBe(`${STRANDED_REASON} · replay window closed · no lookup by intent (BR-14) · reconcile reads the run source · nothing is sent again`);
    await settle(200);
    expect(posts("/reconcile")).toHaveLength(0);
    expect(document.querySelector("[data-auto-reconcile]")).toBeNull();
  });
});

/* ------------------------------------------------------ F5-27 copy */

describe("S11-B5 · F5-27 no wave words on Retry review and prepare", () => {
  it("says what the server publishes, never NOT_AVAILABLE_IN_WAVE", () => {
    expect(RETRY_REVIEW_REASON).not.toMatch(/NOT_AVAILABLE_IN_WAVE|arrives with/);
    expect(PREPARE_REASON).not.toMatch(/NOT_AVAILABLE_IN_WAVE/);
    expect(RETRY_REVIEW_REASON).toContain("reviews.request");
    expect(TID).toMatch(/^tsk_/);
  });
});

// S11-A1
/* ------------------------------------------- S11-A1 · 04 F9-07, projection, window sets, contract pins */

describe("S11-A1 · 04 Verify", () => {
  it("F9-07 (pure): node-level attention first; with only review-remaining attention the node whose command moved last with a run; else nothing", () => {
    const { detail } = s6WaitingOnReady();
    const nodes = detail.head_nodes ?? [];
    const [a, b] = nodes;
    const ran = { ...a, command: { ...(a.command ?? nodes.find((node) => node.command)!.command!), run_id: `rrun_${"8".repeat(32)}`, updated_at_utc_ms: 50 } };
    const later = { ...b, command: { ...(b.command ?? nodes.find((node) => node.command)!.command!), run_id: `rrun_${"9".repeat(32)}`, updated_at_utc_ms: 90 } };
    const remaining = [{ node_id: a.node_id, reason_code: "REMAINING_SCOPE_APPROVAL_EXPIRED", next_action_ids: ["experiments.review_remaining" as const] }];
    expect(recoverDefaultNode([ran, later], remaining)).toBe(later.node_id);
    expect(recoverDefaultNode([ran, later], [{ node_id: a.node_id, reason_code: "OUTCOME_UNKNOWN", next_action_ids: ["commands.reconcile", "navigation.resolve"] }])).toBe(a.node_id);
    expect(recoverDefaultNode([ran, later], [])).toBeNull();
    expect(recoverDefaultNode([{ ...a, command: null }], remaining)).toBeNull();
  });

  it("F9-07 (screen): with the server's default selection and only review-remaining attention, 04 reads the snapshot of the node with the run; nothing is stored", async () => {
    const waiting = s6WaitingOnReady();
    const plan = s6ReadyPlan();
    const nodes = waiting.detail.head_nodes ?? [];
    const withCommand = nodes.find((node) => node.command !== null)!;
    const target = { ...withCommand, state: "ADMITTED" as const, command: { ...withCommand.command!, state: "ADMITTED" as const, run_id: `rrun_${"7".repeat(32)}`, updated_at_utc_ms: 1790900000900 } };
    const expired = nodes.find((node) => node.node_id !== target.node_id)!;
    const head_nodes = nodes.map((node) => (node.node_id === target.node_id ? target : node));
    const detail = { ...waiting.detail, head_nodes, attention: [{ node_id: expired.node_id, reason_code: "REMAINING_SCOPE_APPROVAL_EXPIRED", next_action_ids: ["experiments.review_remaining" as const] }], etag: "\"s11a1-recover\"" };
    const state: Server = { detail, plans: { [plan.plan_revision_id]: plan }, commands: {}, snapshot: () => s6Snapshot(detail, plan), post: () => undefined };
    serve(state);
    renderAt(VERIFY);
    await waitFor(() => expect(calls.some((call) => call.method === "GET" && call.url.includes("/snapshot") && call.url.includes(`node_id=${target.node_id}`))).toBe(true), READ_WAIT);
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/selection"))).toBe(false);
  });

  it("F14-05 projection: a running command read with a stored projection adds one PROJECTION row, never the run's word", () => {
    const read = { ...s5Command("admitted") } as AiNativeCommandRead;
    const projected = { ...read, observation: { ...read.observation, projection: { authority: "PROJECTION" as const, run_id: read.run_id ?? "r", native_status: "RUNNING", terminal: false, seq: 3, source: "COMMAND_READ" as const, observed_at_utc_ms: Date.UTC(2026, 9, 25, 14, 32, 7) } } };
    const row = resultRows({ view: "running", command: projected, lastReconcile: null }).find((item) => item.k === "projection");
    expect(row).toMatchObject({ v: "RUNNING · observed 14:32Z · seq 3", note: PROJECTION_NOTE });
    expect(projectionText(read)).toBeNull();
    expect(resultRows({ view: "running", command: read, lastReconcile: null }).some((item) => item.k === "projection")).toBe(false);
  });

  it("C4 B5-F15-01: a DRAFT batch shows its window sets; a bad bound gates Check plan; a good set compiles the plan's spec with only the window sets replaced", async () => {
    const ready = s6ReadyPlan();
    const draftPlan = { ...ready, compilation_status: "DRAFT" as const };
    const base = s6WaitingOnReady().detail;
    const detail = { ...base, experiment: { ...base.experiment, head_plan_revision_id: draftPlan.plan_revision_id }, approvals: [], etag: "\"s11a1-draft\"" };
    const state: Server = { detail, plans: { [draftPlan.plan_revision_id]: draftPlan }, commands: {}, snapshot: () => s6Snapshot(detail, draftPlan), post: () => json(409, { error: { code: "PLAN_HEAD_CONFLICT", message: "x" }, request_id: "r" }) };
    serve(state);
    renderAt(VERIFY);
    await waitFor(() => expect(document.querySelector("[data-window-sets]")).not.toBeNull(), READ_WAIT);
    const sets = (draftPlan.spec as AiNativeBatchSpec).window_sets;
    const key = sets[0].window_key;
    const check = () => [...document.querySelectorAll("[data-window-sets] button")].find((button) => button.textContent === "Check plan") as HTMLButtonElement;
    fireEvent.change(document.querySelector(`[data-window-bound="${key}.3"]`) as HTMLInputElement, { target: { value: "2020-01-01" } });
    expect(check().disabled).toBe(true);
    expect(document.querySelector("[data-window-sets]")?.textContent).toContain(`window_sets.${key}.windows.holdout · PROBE_WINDOW_EMPTY`);
    const original = windowSetInputsOf(draftPlan.spec as AiNativeBatchSpec)[key];
    fireEvent.change(document.querySelector(`[data-window-bound="${key}.3"]`) as HTMLInputElement, { target: { value: original[3] } });
    await waitFor(() => expect(check().disabled).toBe(false));
    fireEvent.click(check());
    await waitFor(() => expect(posts("/plans")).toHaveLength(1));
    const sent = posts("/plans")[0].body as { spec: AiNativeBatchSpec; expected_head_plan_revision_id: string };
    expect(sent.expected_head_plan_revision_id).toBe(draftPlan.plan_revision_id);
    expect(sent.spec.configs).toEqual((draftPlan.spec as AiNativeBatchSpec).configs);
    expect(sent.spec.window_sets).toEqual(batchSpecOfWindowSets(draftPlan.spec as AiNativeBatchSpec, windowSetInputsOf(draftPlan.spec as AiNativeBatchSpec)).window_sets);
    expect(windowSetIssues({ w: ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"] })).toEqual([]);
    expect(windowSetIssues({ w: ["2026-01-01", "x", "2026-01-03", "2026-01-04"] }).map((row) => row.field)).toEqual(["window_sets.w.oos.start"]);
  });

  it("C4 B5-F15-02: a WORKSPACE_REVISION plan reads its B1 contract; a declared FIXED pin is prefilled, a range never", async () => {
    const DRAFT_ID = `dft_${"a".repeat(20)}`;
    const REVISION_ID = `drv_${"a".repeat(20)}`;
    const incomplete = s5IncompletePlan();
    const plan = { ...incomplete, spec: { ...incomplete.spec, source: { kind: "WORKSPACE_REVISION", draft_id: DRAFT_ID, revision_id: REVISION_ID, digest: `sha256:${"a".repeat(64)}` } },
      missing: [...incomplete.missing, { field_path: ["parameter_space_overrides", "fee_bps"], reason_code: "IMPORTED_PARAMETER_PIN_REQUIRED" }] } as unknown as AiNativePlanRevision;
    const contract = { schema_version: "ai_native.draft_revision_contract.v1", draft_id: DRAFT_ID, revision_id: REVISION_ID, parse: { state: "PARSED", reason_code: null, message: null, line: null },
      parameters: [{ name: "fee_bps", declaration: {}, role: "FIXED", fixed: { value: { decimal: "2.5" } }, default: { state: "NOT_DECLARED" }, suggested: null, user_selected: null, span: null },
        { name: "entry_z", declaration: {}, role: "RANGE", fixed: null, default: { state: "NOT_DECLARED" }, suggested: { value: 9 }, user_selected: null, span: null }],
      required_pins: ["entry_z"], pins_source: "PREVIEWS" };
    const base = s5ReadyDetail();
    const state: Server = {
      detail: { ...base, experiment: { ...base.experiment, head_plan_revision_id: plan.plan_revision_id } },
      plans: { [plan.plan_revision_id]: plan },
      commands: {},
      snapshot: () => s5Snapshot({ plan, approve: { enabled: false, reason_code: "AI_NATIVE_REASON_PLAN_INCOMPLETE" } }),
      post: () => undefined,
    };
    serve(state);
    const plain = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).includes(`/drafts/${DRAFT_ID}/revisions/${REVISION_ID}/contract`) ? json(200, contract) : plain(url as string, init));
    renderAt(VERIFY);
    /* S12-A3I (A3 §13.2): a FIXED parameter is the contract's value, drawn read-only, not a pin the person must enter; it is still bound. */
    await waitFor(() => expect(document.querySelector("[data-plan-pin-fixed='fee_bps']")?.textContent).toBe("2.5 · fixed by the source's contract · bound as declared"), READ_WAIT);
    expect(document.querySelector("[data-plan-pin='fee_bps']")).toBeNull();
    expect((document.querySelector("[data-plan-pin='entry_z']") as HTMLInputElement).value).toBe("");
    fireEvent.change(document.querySelector("[data-plan-pin='entry_z']") as HTMLInputElement, { target: { value: "1.5" } });
    const check = () => [...document.querySelectorAll("[data-plan-inputs] button")].find((button) => button.textContent === "Check plan") as HTMLButtonElement;
    await waitFor(() => expect(check().disabled).toBe(false));
    fireEvent.click(check());
    await waitFor(() => expect(posts("/plans")).toHaveLength(1));
    expect(posts("/plans")[0].body).toMatchObject({ spec: { pins: { fee_bps: { decimal: "2.5" }, entry_z: { decimal: "1.5" } } } });
  });
});
// end S11-A1
