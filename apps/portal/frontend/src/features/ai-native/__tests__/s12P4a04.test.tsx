/**
 * S12-P4A · screen 04 Verify with QuantBT — missing controls, no-ops, unmapped tests and defects
 * (FEATURE_ACTION_TEST_MATRIX_NOTES §3–§7: QF-04-01, -05, -06, -11, -18, -19, -21, -22, -24; 04 Branch).
 *
 * Every test drives a click or key and checks the request it sends and the state the server then
 * confirms; a refused or absent affordance draws a typed reason and sends nothing.
 * [UI_FIXTURE lane: fetch stubs] — fixture evidence, never a real-lane receipt.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { ActionAffordance, AiNativeProbeSpec, AiNativeCommandRead, AiNativeExperimentDetail, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { refinePath, verifyPath } from "../routes";
import { COUNTER_NOT_OFFERED } from "../state/counterexamples";
import { PREPARE_NOT_OFFERED } from "../screens/VerifyProbe";
import {
  DOCK_RUN_LABEL,
  DOCK_RUN_NEEDS_CHECK,
  PLAN_HEAD_LINE,
  REGISTER_ON_03,
  RELOAD_PLAN_LABEL,
  REVIEW_SETUP_REASON,
} from "../state/verify";
import {
  AGENT_TRN,
  affordance,
  json,
  listPage,
  r3Sources,
  s5ApprovedDetail,
  s5Command,
  s5ReadyDetail,
  s5ReadyPlan,
  s5Receipt,
  s5Snapshot,
  s5Summary,
  s6Detail,
  s6PlanOf,
  s6Read,
  s6Snapshot,
  S5_PL,
  S5_PL_DRAFT,
  S5_XPT,
  session,
  SID,
  TID,
} from "./fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  /* The view state (agent tab, dock tab) is kept per actor in this tab's storage: each test starts from the default layout. */
  window.sessionStorage.clear();
  window.localStorage.clear();
});

const API = "/api/v1/quantbt/ai-native";
const VERIFY = verifyPath(SID);
const WAIT = { timeout: 2000 };

type Body = Record<string, unknown> | undefined;
type Call = { url: string; method: string; body: Body };
let calls: Call[] = [];
const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));
const gets = (fragment: string) => calls.filter((call) => call.method === "GET" && call.url === `${API}${fragment}`);

/* ------------------------------------------------------------- probe server */

interface ProbeServer {
  snapshot: SessionSnapshot;
  detail: AiNativeExperimentDetail;
  plans: Record<string, AiNativePlanRevision>;
  command: AiNativeCommandRead | null;
  onApprove: () => Response;
  onCompile: () => Response;
  onCreate: () => Response;
  list?: unknown;
}

let probe: ProbeServer;

function reviewServer(): ProbeServer {
  const state: ProbeServer = {
    snapshot: s5Snapshot(),
    detail: s5ReadyDetail(),
    plans: { [S5_PL]: s5ReadyPlan() },
    command: null,
    onApprove: () => {
      state.detail = s5ApprovedDetail("ready");
      state.command = s5Command("ready");
      state.snapshot = s5Snapshot({ approval: "VALID", approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
      return json(202, s5Receipt());
    },
    onCompile: () => json(409, { error: { code: "PLAN_HEAD_CONFLICT", message: "x" }, request_id: "r" }),
    onCreate: () => json(409, { error: { code: "AI_NATIVE_IDEMPOTENCY_CONFLICT", message: "x" }, request_id: "r" }),
  };
  return state;
}

/** The probe spec's source (the S5 samples are single probes). */
function probeSource(plan: AiNativePlanRevision): AiNativeProbeSpec["source"] {
  return (plan.spec as AiNativeProbeSpec).source;
}

function draftPlan(): AiNativePlanRevision {
  return {
    ...s5ReadyPlan(),
    plan_revision_id: S5_PL_DRAFT,
    seq: 1,
    parent_plan_revision_id: null,
    author: { kind: "AGENT", task_id: TID, turn_id: AGENT_TRN },
    compilation_status: "DRAFT",
    nodes: [],
    execution_manifest_digest: null,
  };
}

/** A DRAFT head: the header CTA is Check plan. */
function draftServer(prepare = true): ProbeServer {
  const state = reviewServer();
  const draft = draftPlan();
  state.plans = { [S5_PL_DRAFT]: draft, [S5_PL]: s5ReadyPlan() };
  state.detail = { ...state.detail, experiment: { ...state.detail.experiment, head_plan_revision_id: S5_PL_DRAFT } };
  state.snapshot = s5Snapshot({ plan: draft, prepare, approve: { enabled: false, reason_code: "AI_NATIVE_REASON_PLAN_INCOMPLETE" } });
  return state;
}

function serveProbe(state: ProbeServer) {
  probe = state;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const s = probe;
      if (url.includes("/snapshot")) return json(200, s.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url === `${API}/experiments/${S5_XPT}/approvals` && method === "POST") return s.onApprove();
      if (url === `${API}/experiments/${S5_XPT}/plans` && method === "POST") return s.onCompile();
      if (url === `${API}/experiments` && method === "POST") return s.onCreate();
      if (url.startsWith(`${API}/experiments?`)) return json(200, s.list ?? { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [s.detail.experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      if (url === `${API}/experiments/${S5_XPT}`) return json(200, s.detail);
      if (url.startsWith(`${API}/plans/`)) {
        const id = decodeURIComponent(url.slice(`${API}/plans/`.length));
        return s.plans[id] ? json(200, s.plans[id]) : json(404, { error: { code: "PLAN_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/commands/`)) return s.command ? json(200, s.command, { ETag: s.command.etag }) : json(404, { error: { code: "COMMAND_NOT_READABLE", message: "x" }, request_id: "r" });
      if (url.startsWith(`${API}/authoring/sources`)) {
        return json(200, r3Sources([], [{ alpha_id: "a_sample_imported_rsi", alpha_version_id: "av_sample_imported_rsi_1_0_0", version_label: "1.0.0", lifecycle_state: "DRAFT", source_digest: "6".repeat(64) }]));
      }
      return json(200, listPage([session()]));
    }),
  );
}

function Where() {
  const location = useLocation();
  return (
    <div data-testid="where" data-state={JSON.stringify(location.state ?? null)}>
      {location.pathname}
      {location.search}
    </div>
  );
}
const where = () => screen.getByTestId("where").textContent;
const whereState = () => JSON.parse(screen.getByTestId("where").getAttribute("data-state") ?? "null") as unknown;

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/new" element={<div data-testid="new-run">new run</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openProbe(state: ProbeServer, until: () => void) {
  serveProbe(state);
  renderAt(VERIFY);
  await waitFor(until, WAIT);
}

const cta = () => document.querySelector("[data-header-cta] button") as HTMLButtonElement;
const ctaReason = () => document.querySelector("[data-header-cta] [data-reason]")?.textContent ?? "";
/* The cold view also reads `Approve & run` (disabled): wait for the experiment card the plan read draws. */
const cardReady = () => expect(document.querySelector("[data-verify-card='experiment']")).not.toBeNull();
const dockRun = () => document.querySelector("[data-dock-run] button") as HTMLButtonElement | null;

function openActions(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  return document.querySelector("[data-actions-popover]") as HTMLElement;
}

/* -------------------------------------------------------------- QF-04-05 */

describe("S12-P4A · QF-04-05 dock Run with QuantBT", () => {
  it("is the same experiments.approve as Approve & run: one POST with the plan's exact digest, then the server's approved state", async () => {
    await openProbe(reviewServer(), cardReady);
    const button = dockRun();
    expect(button?.textContent).toBe(DOCK_RUN_LABEL);
    expect(button?.closest("[data-action-id]")?.getAttribute("data-action-id")).toBe("experiments.approve");
    expect(button?.disabled).toBe(false);
    fireEvent.click(button as HTMLButtonElement);
    fireEvent.click(cta()); // the header CTA while the dock's request is in flight: same intent, no second POST
    await waitFor(() => expect(posts(`/experiments/${S5_XPT}/approvals`)).toHaveLength(1), WAIT);
    expect(posts("/approvals")[0].body).toMatchObject({ plan_revision_id: S5_PL, execution_manifest_digest: s5ReadyPlan().execution_manifest_digest, consent: { execute_exact_plan: true } });
    await waitFor(() => expect(dockRun()?.disabled).toBe(true), WAIT);
    expect(posts("/approvals")).toHaveLength(1);
  });

  it("waits for Check plan on a DRAFT head (typed reason, nothing sent)", async () => {
    await openProbe(draftServer(), () => expect(cta().textContent).toBe("Check plan"));
    expect(dockRun()?.disabled).toBe(true);
    expect(document.querySelector("[data-dock-run] [data-reason]")?.textContent).toBe(`${DOCK_RUN_LABEL} · ${DOCK_RUN_NEEDS_CHECK}`);
    expect(document.querySelector("[data-dock-run] [data-reason]")?.getAttribute("data-reason-kind")).toBe("PRECONDITION");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});

/* -------------------------------------------------------------- QF-04-01 */

describe("S12-P4A · QF-04-01 Check plan and the cold Prepare follow their experiments.prepare row", () => {
  it("Check plan without the row: disabled with the typed reason, no compile; with the row: one compile, then the server's READY plan", async () => {
    await openProbe(draftServer(false), () => expect(cta().textContent).toBe("Check plan"));
    expect(cta().disabled).toBe(true);
    expect(ctaReason()).toBe(PREPARE_NOT_OFFERED);
    fireEvent.click(cta());
    expect(posts("/plans")).toHaveLength(0);
    cleanup();

    const state = draftServer(true);
    state.onCompile = () => {
      state.detail = s5ReadyDetail();
      state.snapshot = s5Snapshot();
      return json(201, s5ReadyPlan());
    };
    await openProbe(state, () => expect(cta().textContent).toBe("Check plan"));
    expect(cta().disabled).toBe(false);
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Approve & run"), WAIT);
    expect(posts(`/experiments/${S5_XPT}/plans`)).toHaveLength(1);
    expect(posts(`/experiments/${S5_XPT}/plans`)[0].body).toMatchObject({ expected_head_plan_revision_id: S5_PL_DRAFT });
  });

  it("cold picker: no prepare row → Prepare experiment disabled with the reason; a row → one POST /experiments and 04 reads the new experiment", async () => {
    const empty = { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"empty\"" };
    const off = reviewServer();
    off.snapshot = s5Snapshot({ plan: null, prepare: false });
    off.list = empty;
    await openProbe(off, () => expect(document.querySelector("[data-verify-picker] [data-pick-version] button")).not.toBeNull());
    const blocked = document.querySelector("[data-verify-picker] [data-pick-version] button") as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
    expect(document.querySelector("[data-prepare-block]")?.textContent).toBe(`Prepare experiment · ${PREPARE_NOT_OFFERED}`);
    expect(document.querySelector("[data-prepare-block]")?.getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    cleanup();

    const on = reviewServer();
    on.snapshot = s5Snapshot({ plan: null });
    on.list = empty;
    on.onCreate = () => {
      on.snapshot = s5Snapshot();
      on.list = undefined;
      return json(201, { schema_version: "ai_native.experiment_create.v1", experiment: s5ReadyDetail().experiment, plan_revision: s5ReadyPlan(), replayed: false });
    };
    await openProbe(on, () => expect(document.querySelector("[data-verify-picker] [data-pick-version] button")).not.toBeNull());
    const prepare = document.querySelector("[data-verify-picker] [data-pick-version] button") as HTMLButtonElement;
    expect(prepare.disabled).toBe(false);
    expect(document.querySelector("[data-prepare-block]")).toBeNull();
    fireEvent.click(prepare);
    await waitFor(() => expect(posts("/experiments")).toHaveLength(1), WAIT);
    expect(posts("/experiments")[0].body).toMatchObject({ session_id: SID, spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_version_id: "av_sample_imported_rsi_1_0_0" } } });
    await waitFor(() => expect(cta().textContent).toBe("Approve & run"), WAIT);
  });
});

/* -------------------------------------------------------------- QF-04-19 */

describe("S12-P4A · QF-04-19 PLAN_HEAD_CONFLICT recovery", () => {
  it("a lost compile says the plan moved and offers Reload plan; the reload re-reads the experiment and the new head, never compiles again", async () => {
    const state = draftServer(true);
    await openProbe(state, () => expect(cta().textContent).toBe("Check plan"));
    fireEvent.click(cta());
    await waitFor(() => expect(document.querySelector("[data-plan-head-conflict]")).not.toBeNull(), WAIT);
    expect(document.querySelector("[data-plan-head-conflict]")?.textContent).toContain(`experiments.prepare · 409 PLAN_HEAD_CONFLICT · ${PLAN_HEAD_LINE}`);
    expect(posts("/plans")).toHaveLength(1);
    /* Another tab compiled meanwhile: the server's head is now the READY revision. */
    state.detail = s5ReadyDetail();
    state.snapshot = s5Snapshot();
    const before = gets(`/experiments/${S5_XPT}`).length;
    fireEvent.click(screen.getByRole("button", { name: RELOAD_PLAN_LABEL }));
    await waitFor(() => expect(cta().textContent).toBe("Approve & run"), WAIT);
    expect(gets(`/experiments/${S5_XPT}`).length).toBeGreaterThan(before);
    await waitFor(() => expect(document.querySelector("[data-plan-head-conflict]")).toBeNull(), WAIT);
    expect(posts("/plans")).toHaveLength(1);
    expect(posts("/approvals")).toHaveLength(0);
  });
});

/* -------------------------------------------- QF-04-21 / QF-04-22 / QF-04-24 */

describe("S12-P4A · QF-04-21/-22 New Run carries the registered version; no decorative composer rows", () => {
  it("Review setup opens New Run bound to the plan's registered version (New Run prefill), nothing posted", async () => {
    await openProbe(reviewServer(), cardReady);
    const plan = s5ReadyPlan();
    const source = probeSource(plan) as { alpha_id: string; alpha_version_id: string };
    fireEvent.click(screen.getByRole("button", { name: "Review setup" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/runs/new?alpha=${source.alpha_id}&av=${source.alpha_version_id}`), WAIT);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("composer Actions: Quick QuantBT probe is gone; Send to full verification opens the bound New Run; Find counterexamples follows its row", async () => {
    await openProbe(reviewServer(), cardReady);
    let pop = openActions();
    expect(within(pop).queryByRole("button", { name: "Quick QuantBT probe" })).toBeNull();
    const counter = within(pop).getByRole("button", { name: "Find counterexamples" }) as HTMLButtonElement;
    expect(counter.disabled).toBe(true);
    expect(pop.textContent).toContain(`Find counterexamples · ${COUNTER_NOT_OFFERED}`);
    fireEvent.click(within(pop).getByRole("button", { name: "Send to full verification" }));
    const source = probeSource(s5ReadyPlan()) as { alpha_id: string; alpha_version_id: string };
    await waitFor(() => expect(where()).toBe(`/research/quantbt/runs/new?alpha=${source.alpha_id}&av=${source.alpha_version_id}`), WAIT);
    cleanup();

    const withRow = reviewServer();
    withRow.snapshot = { ...withRow.snapshot, available_actions: [...withRow.snapshot.available_actions, affordance({ action_id: "analysis.find_counterexamples", target_ref: "ana_aaaaaaaaaaaaaaaaaaaa", effect_class: "ANALYZE_BOUNDED" })] };
    await openProbe(withRow, cardReady);
    pop = openActions();
    const enabled = within(pop).getByRole("button", { name: "Find counterexamples" }) as HTMLButtonElement;
    expect(enabled.disabled).toBe(false);
    expect(enabled.getAttribute("data-action-id")).toBe("analysis.find_counterexamples");
  });

  it("a workspace-draft source: Send to full verification and Review setup say why (SOURCE_INVALID), nothing opens", async () => {
    const state = reviewServer();
    const plan = s5ReadyPlan();
    const draftSourced: AiNativePlanRevision = { ...plan, compilation_status: "INCOMPLETE", nodes: [], execution_manifest_digest: null /* S12-P19: an unregistered source compiles no node */, spec: { ...plan.spec, source: { kind: "WORKSPACE_REVISION", draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", revision_id: "rev_aaaaaaaaaaaaaaaaaaaa", digest: probeSource(plan).digest } } as AiNativePlanRevision["spec"] };
    state.plans = { [S5_PL]: draftSourced };
    await openProbe(state, cardReady);
    const setup = screen.getByRole("button", { name: "Review setup" }) as HTMLButtonElement;
    expect(setup.disabled).toBe(true);
    const reason = document.getElementById(setup.getAttribute("aria-describedby") as string);
    expect(reason?.textContent).toBe(`Review setup · ${REVIEW_SETUP_REASON}`);
    expect(reason?.getAttribute("data-reason-kind")).toBe("SOURCE_INVALID");
    const pop = openActions();
    expect((within(pop).getByRole("button", { name: "Send to full verification" }) as HTMLButtonElement).disabled).toBe(true);
    expect(pop.textContent).toContain(`Send to full verification · ${REVIEW_SETUP_REASON}`);
    expect(where()).toBe(VERIFY);
  });

  it("QF-04-24 Ask follow-up moves focus to the composer on the Conversation tab; nothing is sent", async () => {
    await openProbe(reviewServer(), cardReady);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    fireEvent.click(screen.getByRole("tab", { name: "Conversation" }));
    const ask = document.querySelector("[data-ask-follow-up]") as HTMLButtonElement;
    fireEvent.click(ask);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" })));
    expect(screen.getByRole("tab", { name: "Conversation" }).getAttribute("aria-selected")).toBe("true");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});

/* -------------------------------------------------------------- QF-04-06 */

describe("S12-P4A · QF-04-06 register stage of a workspace draft opens 03 on that exact revision", () => {
  it("the register chip shows Register on 03; the click carries the revision as RefineEntryState, registers nothing here", async () => {
    const state = reviewServer();
    const plan = s5ReadyPlan();
    const digest = probeSource(plan).digest;
    const draftSourced: AiNativePlanRevision = { ...plan, compilation_status: "INCOMPLETE", nodes: [], execution_manifest_digest: null /* S12-P19: an unregistered source compiles no node */, spec: { ...plan.spec, source: { kind: "WORKSPACE_REVISION", draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", revision_id: "rev_aaaaaaaaaaaaaaaaaaaa", digest } } as AiNativePlanRevision["spec"] };
    state.plans = { [S5_PL]: draftSourced };
    await openProbe(state, () => expect(document.querySelector("[data-stage='register']")).not.toBeNull());
    expect(document.querySelector("[data-stage-register]")).toBeNull();
    fireEvent.click(document.querySelector("[data-stage='register']") as HTMLButtonElement);
    const button = within(document.querySelector("[data-stage-register]") as HTMLElement).getByRole("button", { name: REGISTER_ON_03 });
    /* Stop the 03 screen's reads from mattering: only the navigation is checked. */
    fireEvent.click(button);
    await waitFor(() => expect(where()).toBe(refinePath(SID)), WAIT);
    expect(whereState()).toEqual({ source_ref: { kind: "WORKSPACE_REVISION", draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", revision_id: "rev_aaaaaaaaaaaaaaaaaaaa", digest } });
    expect(posts("/registrations")).toHaveLength(0);
  });
});

/* --------------------------------------------- S12-P19 (p19c, real-lane defects) */

describe("S12-P19 · 04 on what the server really publishes", () => {
  const VERSION = "av_p19c_bound_1_0_0";
  const ALPHA = "p19c-bound";
  /** A compiled plan of a workspace draft: the compiler binds the registered version in the node's requested spec. */
  function boundPlan(): AiNativePlanRevision {
    const plan = s5ReadyPlan();
    return {
      ...plan,
      nodes: plan.nodes.map((node) => ({ ...node, requested_spec: { ...node.requested_spec, alpha_binding: { alpha_id: ALPHA, alpha_version_id: VERSION } } as never })),
      spec: { ...plan.spec, source: { kind: "WORKSPACE_REVISION", draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", revision_id: "rev_aaaaaaaaaaaaaaaaaaaa", digest: probeSource(plan).digest } } as AiNativeProbeSpec,
    };
  }

  it("QF-04-06: a plan compiled on registered bytes never reads NOT_REGISTERED; no Register on 03; Review setup opens on the bound version", async () => {
    const state = reviewServer();
    state.plans = { [S5_PL]: boundPlan() };
    await openProbe(state, cardReady);
    const chip = document.querySelector("[data-stage='register']") as HTMLButtonElement;
    expect(chip.textContent).toBe("register");
    fireEvent.click(chip);
    expect(document.querySelector("[data-stage-detail]")?.textContent).toContain(VERSION);
    expect(document.querySelector("[data-stage-register]")).toBeNull();
    expect(document.body.textContent).not.toContain("workspace draft · not registered");
    const review = document.querySelector("[data-review-setup]") as HTMLButtonElement;
    expect(review.disabled).toBe(false);
    fireEvent.click(review);
    await waitFor(() => expect(where()).toContain(`alpha=${ALPHA}&av=${VERSION}`), WAIT);
  });

  it("QF-04-21: open › reads the run's own navigation row when the server's untargeted navigation row comes first", async () => {
    const state = reviewServer();
    state.detail = s5ApprovedDetail("admitted");
    state.command = s5Command("admitted");
    const snapshot = s5Snapshot({ approval: "VALID", command: s5Summary(s5Command("admitted")), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
    /* gateway/policy.ts publishes `ai_native_loop` first, target_ref null, on every snapshot. */
    state.snapshot = { ...snapshot, available_actions: [affordance({ action_id: "navigation.resolve", target_ref: null, effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "ai_native_loop", ref: null } }), ...snapshot.available_actions] };
    await openProbe(state, () => expect(document.querySelector("[data-result='run_id'] .v")?.textContent).toContain("rrun_"));
    const open = await waitFor(() => {
      const button = document.querySelector("[data-open-progress]") as HTMLButtonElement | null;
      expect(button).not.toBeNull();
      return button as HTMLButtonElement;
    }, WAIT);
    expect(open.disabled).toBe(false);
    expect(document.body.textContent).not.toContain("run_progress not offered for this run");
  });
});

/* ------------------------------------------------------- Activity on a probe */

describe("S12-P4A · 04 Activity controls (probe)", () => {
  it("Pause / Steer are tasks.control (S12-P4B); Branch goes through navigation.resolve and a disabled ai_native_next row blocks it", async () => {
    const state = reviewServer();
    state.snapshot = { ...state.snapshot, available_actions: [...state.snapshot.available_actions, affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED", enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION", navigation_target: { target_key: "ai_native_next", ref: SID } } as Partial<ActionAffordance>)] };
    await openProbe(state, cardReady);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const group = screen.getByRole("group", { name: "Agent controls" });
    const pause = within(group).getByRole("button", { name: "Pause" });
    expect(pause.getAttribute("data-action-id")).toBe("tasks.control"); // S12-P4B: Pause is tasks.control now, never NOT_BUILT
    expect(pause.getAttribute("data-reason-kind")).not.toBe("NOT_BUILT");
    const branch = within(group).getByRole("button", { name: "Branch" }) as HTMLButtonElement;
    expect(branch.disabled).toBe(true);
    expect(branch.getAttribute("data-reason-kind")).toBe("NOT_PERMITTED");
    const line = document.getElementById(pause.getAttribute("aria-describedby") as string)?.textContent ?? "";
    expect(line).not.toContain("not built yet");
    expect(line).not.toContain("single probe");
  });
});

/* ------------------------------------------------------------- batch server */

interface BatchServer {
  detail: AiNativeExperimentDetail;
  plans: Record<string, AiNativePlanRevision>;
  commands: Record<string, AiNativeCommandRead>;
  snap: Parameters<typeof s6Snapshot>[2];
  post: (path: string, body: Body) => Response | Promise<Response> | undefined;
}
let batch: BatchServer;

function serveBatch(state: BatchServer) {
  batch = state;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const s = batch;
      const xpt = s.detail.experiment.experiment_id;
      const head = s.plans[s.detail.experiment.head_plan_revision_id as string];
      if (url.includes("/snapshot")) {
        const nodeId = new URL(url, "http://localhost").searchParams.get("node_id");
        return json(200, s6Snapshot(s.detail, head, { ...s.snap, ...(nodeId ? { nodeId, explicit: true } : {}) }));
      }
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (method === "POST") return (await s.post(url.slice(API.length), body)) ?? json(409, { error: { code: "AI_NATIVE_IDEMPOTENCY_CONFLICT", message: "x" }, request_id: "r" });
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

function recoverServer(): BatchServer {
  const rec = s6Detail("batch-recover");
  const admitted = rec.commands[0];
  const plan = s6PlanOf(rec);
  return { detail: rec, plans: { [plan.plan_revision_id]: plan }, commands: { [admitted.command_id]: s6Read(admitted, rec.approvals[0], "admitted") }, snap: {}, post: () => undefined };
}

const nodeOf = (detail: AiNativeExperimentDetail, key: string) => (detail.head_nodes ?? []).find((node) => node.node_key === key) as NonNullable<AiNativeExperimentDetail["head_nodes"]>[number];
const selectedRow = () => document.querySelector('[data-result="selected"] .v')?.textContent ?? null;

async function settle(ms = 120) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe("S12-P4A · QF-04-18 node selection POST: one in flight, latest wins, no repeat", () => {
  it("three quick clicks send two POSTs (the first, then the newest after it answers); clicking the stored node again sends nothing", async () => {
    const state = recoverServer();
    const rec = state.detail;
    let release: (() => void) | null = null;
    state.post = (path, body) => {
      if (!path.endsWith("/selection")) return undefined;
      const answer = json(200, { schema_version: "ai_native.view_selection.v1", selection_id: "vsl_bflnts4l62duzmcpambi", session_id: SID, view_context_id: "vc_main", seq: 1, experiment_id: rec.experiment.experiment_id, node_id: (body as { node_id: string }).node_id, selected_at_utc_ms: 1790900001000, replayed: false });
      if (release === null) return new Promise<Response>((resolve) => { release = () => resolve(answer); });
      return answer;
    };
    serveBatch(state);
    renderAt(VERIFY);
    await waitFor(() => expect(selectedRow()).toBe("b w1 · node 4 of 6"), WAIT);
    fireEvent.click(document.querySelector("[data-select-node='a.w2']") as HTMLButtonElement);
    await waitFor(() => expect(posts("/selection")).toHaveLength(1), WAIT);
    fireEvent.click(document.querySelector("[data-select-node='a.w1']") as HTMLButtonElement);
    fireEvent.click(document.querySelector("[data-select-node='b.w1']") as HTMLButtonElement);
    await settle();
    expect(posts("/selection")).toHaveLength(1); // nothing concurrent
    await act(async () => {
      (release as unknown as () => void)();
    });
    await waitFor(() => expect(posts("/selection")).toHaveLength(2), WAIT);
    expect(posts("/selection")[1].body).toEqual({ experiment_id: rec.experiment.experiment_id, node_id: nodeOf(rec, "b.w1").node_id });
    await settle();
    fireEvent.click(document.querySelector("[data-select-node='b.w1']") as HTMLButtonElement);
    await settle();
    expect(posts("/selection")).toHaveLength(2);
  });
});

describe("S12-P4A · QF-04-11 a batch head never borrows the single-probe copy", () => {
  it("without pause / resume rows the Activity row names the dispatch actions as not offered; Steer is the card's experiments.steer", async () => {
    const state = recoverServer();
    state.snap = { batchOn: false };
    serveBatch(state);
    renderAt(VERIFY);
    await waitFor(() => expect(selectedRow()).toBe("b w1 · node 4 of 6"), WAIT);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const group = screen.getByRole("group", { name: "Agent controls" });
    const pause = within(group).getByRole("button", { name: "Pause" });
    const steer = within(group).getByRole("button", { name: "Steer" });
    expect(pause.getAttribute("data-action-id")).toBe("experiments.pause_dispatch");
    expect(steer.getAttribute("data-action-id")).toBe("experiments.steer");
    const line = document.getElementById(pause.getAttribute("aria-describedby") as string)?.textContent ?? "";
    expect(line).toContain("experiments.pause_dispatch not offered in this session");
    expect(line).not.toMatch(/single probe/);
  });
});
