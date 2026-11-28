/**
 * S5-A1 · screen 04 Verify with QuantBT, single probe: the business states of
 * spec 04 §8.3 / §9 as server payloads (S5-B1 samples verbatim; routes 7–9
 * stubbed on the frozen contract while S5-B2 builds the controller):
 * review → Approve → intent (no run) → poll → running with the 202 run id
 * (04-A02, A21); quota without automatic retry; unknown → at most three
 * reconciles → FOUND on every panel (04-A03, A08); UNKNOWN → lookup
 * unavailable; rejected with the native code; double click → one key
 * (04-A14); Stop agent sends tasks.control only (04-A20, UXB-T060);
 * incomplete refusals verbatim; agent DRAFT needs Check plan; FIXTURE
 * labels; no batch or performance words; the live region; and the two entry
 * actions (03 Prepare experiment, 02 Quick QuantBT probe).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeCommandRead, AiNativeExperimentDetail, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { refinePath, resolveNavigationTarget, verifyPath, writePath } from "../routes";
import { STEPS } from "../shell/AiNativeShell";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { EXPERIMENT_COPY, reconcileRefusalLine, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { PortalApiError } from "../../../lib/api";
import {
  CHECK_PLAN_TITLE,
  expiredUnsent,
  runLabel,
  commandPollDelay,
  LOOKUP_UNAVAILABLE,
  REASON_INCOMPLETE,
  REASON_INTENT,
  REASON_QUOTA,
  ctaModel,
  nextLine,
  REASON_REJECTED,
  REASON_REVOKED,
  REASON_RUNNING,
  resultRows,
  VERIFY_TIMING,
  verifyView,
} from "../state/verify";
import {
  AGENT_TRN,
  affordance,
  ATT,
  ev,
  DFT,
  draftRevision,
  json,
  listPage,
  pathAFixture,
  r3Registration,
  r3Snapshot,
  r3Sources,
  R3_ALPHA_VERSION,
  R3_REG,
  s5ApprovedDetail,
  s5Command,
  s5IncompletePlan,
  s5ReadyDetail,
  s5ReadyPlan,
  s5Receipt,
  s5Reconcile,
  s5Snapshot,
  s5Summary,
  S5_APV,
  S5_CMD,
  S5_DIGEST,
  S5_NOD,
  S5_PL,
  S5_PL_DRAFT,
  S5_PROFILE,
  S5_RUN,
  S5_XPT,
  S4_SOURCE_CANDIDATE,
  session,
  SID,
  TID,
  MKT,
  barsPage,
  marketBinding,
  analysisList,
  exposurePage,
} from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const VERIFY = verifyPath(SID);
const COMMAND_DELAY_MS = Number(process.env.VERIFY_COMMAND_DELAY_MS ?? "0");
/* waitFor timeout that covers a delayed command read plus one poll (A-F1). */
const READ_WAIT = { timeout: 1000 + 3 * COMMAND_DELAY_MS };
const BATCH_OR_PERFORMANCE = /Review remaining work|Run the rest|Run this batch|Batch approved|Approve batch|Cheapest check|Revoke approval|Pin Results|dispatch paused|Resume dispatch|PnL|Sharpe|profit factor|drawdown|win rate/i;

type Body = Record<string, unknown> | undefined;
type Call = { url: string; method: string; body: Body };
let calls: Call[] = [];

interface Server {
  snapshot: SessionSnapshot;
  detail: AiNativeExperimentDetail;
  plans: Record<string, AiNativePlanRevision>;
  command: AiNativeCommandRead | null;
  onApprove: (body: Body) => Response;
  onReconcile: (body: Body) => Response;
  onRetry: (body: Body) => Response;
  onCompile: (body: Body) => Response;
  onCreate: (body: Body) => Response;
  extra?: (url: string, method: string, body: Body) => Response | undefined;
}

let server: Server;

function activityPage() {
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 };
}

function controlResult() {
  return {
    schema_version: "ai_native.task_control.v1",
    task: { task_id: TID, session_id: SID, kind: "CHAT", state: "STOPPED", state_reason: "USER_STOP", binding: { kind: "NONE" }, created_at_utc_ms: 1, updated_at_utc_ms: 2, stopped_at_utc_ms: 2 },
    applied: true,
    reason_code: null,
    replayed: false,
  };
}

/** The review server: a READY_TO_APPROVE plan, nothing approved; approve answers the B1 receipt (command READY). */
function reviewServer(): Server {
  const state: Server = {
    snapshot: s5Snapshot(),
    detail: s5ReadyDetail(),
    plans: { [S5_PL]: s5ReadyPlan() },
    command: null,
    onApprove: () => {
      state.detail = s5ApprovedDetail("ready");
      state.command = s5Command("ready");
      state.snapshot = s5Snapshot({ approval: "VALID", command: s5Summary(s5Command("ready")), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
      return json(202, s5Receipt());
    },
    onReconcile: () => json(409, { error: { code: "RECONCILE_NOT_APPLICABLE", message: "x" }, request_id: "r" }),
    onRetry: () => json(409, { error: { code: "COMMAND_NOT_RETRYABLE", message: "x" }, request_id: "r" }),
    onCompile: () => json(409, { error: { code: "PLAN_HEAD_CONFLICT", message: "x" }, request_id: "r" }),
    onCreate: () => json(409, { error: { code: "AI_NATIVE_IDEMPOTENCY_CONFLICT", message: "x" }, request_id: "r" }),
  };
  return state;
}

/** A server already past approval, the command in `kind`. */
function approvedServer(kind: Parameters<typeof s5Command>[0], command: AiNativeCommandRead = s5Command(kind)): Server {
  const state = reviewServer();
  state.detail = { ...s5ApprovedDetail(kind), commands: [s5Summary(command)] };
  state.command = command;
  state.snapshot = s5Snapshot({ approval: "VALID", command: s5Summary(command), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
  return state;
}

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
      const extra = s.extra?.(url, method, body);
      if (extra) return extra;
      if (url.includes("/snapshot")) return json(200, s.snapshot);
      if (url.includes("/activity")) return json(200, activityPage());
      if (url === `${API}/tasks/${TID}/control` && method === "POST") return json(200, controlResult());
      if (url === `${API}/experiments/${S5_XPT}/approvals` && method === "POST") return s.onApprove(body);
      if (url === `${API}/experiments/${S5_XPT}/plans` && method === "POST") return s.onCompile(body);
      if (url === `${API}/experiments` && method === "POST") return s.onCreate(body);
      if (url.startsWith(`${API}/experiments?`)) return json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [s.detail.experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      if (url === `${API}/experiments/${S5_XPT}`) return json(200, s.detail, { ETag: s.detail.etag });
      if (url.startsWith(`${API}/plans/`)) {
        const id = decodeURIComponent(url.slice(`${API}/plans/`.length));
        return s.plans[id] ? json(200, s.plans[id]) : json(404, { error: { code: "PLAN_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url === `${API}/commands/${S5_CMD}/reconcile` && method === "POST") return s.onReconcile(body);
      if (url === `${API}/commands/${S5_CMD}/dispatch` && method === "POST") return s.onRetry(body);
      if (url === `${API}/commands/${S5_CMD}`) {
        /* A-F1: `VERIFY_COMMAND_DELAY_MS` delays the command read (route 7) to prove no assertion depends on it landing early. */
        if (COMMAND_DELAY_MS > 0) await new Promise((resolve) => setTimeout(resolve, COMMAND_DELAY_MS));
        const current = server.command;
        return current ? json(200, current, { ETag: current.etag }) : json(404, { error: { code: "COMMAND_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/authoring/sources`)) {
        return json(200, r3Sources([], [{ alpha_id: "a_sample_imported_rsi", alpha_version_id: "av_sample_imported_rsi_1_0_0", version_label: "1.0.0", lifecycle_state: "DRAFT", source_digest: "6".repeat(64) }]));
      }
      return json(200, listPage([session()]));
    }),
  );
}

function renderAt(path: string, state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[state ? { pathname: path, state } : path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function cta(): HTMLButtonElement {
  const button = document.querySelector("[data-header-cta] button");
  if (!button) throw new Error("no header CTA");
  return button as HTMLButtonElement;
}
const ctaReason = () => document.querySelector("[data-header-cta] [data-reason]")?.textContent ?? "";
const chipText = () => document.querySelector("[data-activity-chip]")?.textContent ?? "";
const stageDetail = () => document.querySelector("[data-stage-detail]")?.textContent ?? "";
const resultValue = (key: string) => document.querySelector(`[data-result="${key}"] .v`)?.textContent ?? null;
const resultNote = (key: string) => document.querySelector(`[data-result="${key}"] .n`)?.textContent ?? null;
const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));

function rowOf(scope: HTMLElement, key: string): string {
  const row = within(scope).getAllByText(key, { selector: ".k" })[0].parentElement as HTMLElement;
  return (row.querySelector(".v") as HTMLElement).textContent ?? "";
}

async function openVerify(state: Server, until: () => void) {
  serve(state);
  const utils = renderAt(VERIFY);
  await waitFor(until, READ_WAIT);
  return utils;
}

/** Every text the live region took, in order (one MutationObserver for the whole test). */
function recordLive(): string[] {
  const said: string[] = [];
  const region = document.querySelector("[data-live-region]") as HTMLElement;
  const observer = new MutationObserver(() => {
    const text = region.textContent ?? "";
    if (text && said[said.length - 1] !== text) said.push(text);
  });
  observer.observe(region, { childList: true, characterData: true, subtree: true });
  return said;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  VERIFY_TIMING.pollFirstMs = 30;
  VERIFY_TIMING.pollMaxMs = 60;
  VERIFY_TIMING.reconcileMs = [20, 20, 20];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  VERIFY_TIMING.pollFirstMs = 2000;
  VERIFY_TIMING.pollMaxMs = 10000;
  VERIFY_TIMING.reconcileMs = [2000, 5000, 15000];
});

/* ------------------------------------------------------------ pure parts */

describe("04 selectors", () => {
  it("derives one business state from plan, approval and command", () => {
    const plan = s5ReadyPlan();
    expect(verifyView({ plan: null, approval: null, command: null })).toBe("cold");
    expect(verifyView({ plan: { ...plan, compilation_status: "DRAFT" }, approval: null, command: null })).toBe("draft");
    // S12-P7 (DX-335, walk-through #12): the incomplete sample carries a refusal → refused; missing inputs only → incomplete.
    expect(verifyView({ plan: s5IncompletePlan(), approval: null, command: null })).toBe("refused");
    expect(verifyView({ plan: { ...s5IncompletePlan(), refusals: [] }, approval: null, command: null })).toBe("incomplete");
    expect(verifyView({ plan, approval: null, command: null })).toBe("review");
    const approval = s5Command("ready").approval;
    expect(verifyView({ plan, approval, command: { state: "READY" } })).toBe("intent");
    expect(verifyView({ plan, approval, command: { state: "DISPATCHING" } })).toBe("intent");
    expect(verifyView({ plan, approval, command: { state: "WAITING_RESOURCE" } })).toBe("quota");
    expect(verifyView({ plan, approval, command: { state: "OUTCOME_UNKNOWN" } })).toBe("unknown");
    expect(verifyView({ plan, approval, command: { state: "FAILED_BEFORE_ADMISSION" } })).toBe("rejected");
    expect(verifyView({ plan, approval: { ...approval, effective: "EXPIRED" }, command: { state: "READY" } })).toBe("expired");
    /* An admitted run stays tracked when the approval expires (HF-V1-13). */
    expect(verifyView({ plan, approval: { ...approval, effective: "EXPIRED" }, command: { state: s5Command("admitted").state } })).toBe("running");
  });

  it("polls 2 s backing off to 10 s, and resolves the 04 targets", () => {
    VERIFY_TIMING.pollFirstMs = 2000;
    VERIFY_TIMING.pollMaxMs = 10000;
    expect([0, 1, 2, 3, 9].map(commandPollDelay)).toEqual([2000, 4000, 8000, 10000, 10000]);
    expect(resolveNavigationTarget("ai_native_verify", SID)).toBe(VERIFY);
    expect(resolveNavigationTarget("ai_native_verify", null)).toBe("/research/quantbt/ai-native/verify");
    expect(resolveNavigationTarget("run_progress", S5_RUN)).toBe(`/research/quantbt/runs/${S5_RUN}/progress`);
    expect(STEPS.find((step) => step.n === "04")?.to).toBe("/research/quantbt/ai-native/verify");
  });
});

/* ---------------------------------------------------------------- screen */

describe("04 Verify with QuantBT", () => {
  it("review → Approve & run → intent (no run) → poll → running with the 202 run id (04-A02, A21)", async () => {
    const state = reviewServer();
    await openVerify(state, () => expect(cta().disabled).toBe(false));
    expect(cta().textContent).toBe("Approve & run");
    expect(cta().title).toBe(`approve Experiment · rev 2 · probe ${S5_PROFILE} · 1 trial · returns a dispatch intent, not a run`);
    expect(chipText()).toBe("awaiting approval");
    expect(resultValue("preflight")).toBe("NOT_CREATED");
    expect(resultNote("preflight")).toBe("JIT at dispatch, after approval");
    expect(resultValue("run_id")).toBe("UNBOUND");
    expect(resultNote("run_id")).toBe("awaiting your approval");
    expect(stageDetail()).toBe("run · awaiting your approval");
    expect(document.querySelector("[data-next-line]")?.textContent).toBe("Next: approve → 05 Read");
    const card = document.querySelector("[data-verify-card='experiment']") as HTMLElement;
    expect(rowOf(card, "will run")).toBe(`1 new run · ${S5_PROFILE} fixed · 1 trial`);
    expect(rowOf(card, "counts")).toBe("planned 1 · reused 0 · admitted 0 · not started 1 · skipped 0");
    expect(within(card).getAllByText("counts", { selector: ".k" })[0].nextElementSibling?.getAttribute("title")).toBe(
      "planned 1 · reused 0 · admitted 0 · not started 1 · skipped 0 · canonical counts · compute and reuse nodes only · validation / review nodes not counted", // S11-F2 (A 3.10): scope statement
    );
    const live = recordLive();

    fireEvent.click(cta());
    await waitFor(() => expect(ctaReason()).toBe(REASON_INTENT));
    const [approve] = posts(`/experiments/${S5_XPT}/approvals`);
    expect(approve.body).toMatchObject({
      plan_revision_id: S5_PL,
      execution_manifest_digest: S5_DIGEST,
      node_ids: [S5_NOD],
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false },
    });
    expect(approve.body).not.toHaveProperty("approved_by");
    expect(approve.body).not.toHaveProperty("state");
    expect(chipText()).toBe("approved");
    expect(stageDetail()).toBe("run · 202 · dispatch intent · not a run · admission next");
    expect(resultValue("approval")).toBe("202 · dispatch intent");
    expect(resultNote("approval")).toBe("not a run · admission comes later");
    expect(resultValue("run_id")).toBe("UNBOUND");
    expect(resultNote("run_id")).toBe("admission pending");
    expect(document.body.textContent).not.toMatch(/rrun_[0-9a-f]{8}/);
    expect(document.querySelector("[data-next-line]")?.textContent).toBe("Next: wait for admission → 05 Read");
    await waitFor(() => expect(live.join(" | ")).toContain(`${S5_APV} · 202 · dispatch intent · not a run · ${S5_CMD} READY`));

    /* The run authority admits the run: the poll reads it; nothing before that said ADMITTED. */
    state.command = s5Command("admitted");
    state.detail = s5ApprovedDetail("admitted");
    state.snapshot = s5Snapshot({ approval: "VALID", command: s5Summary(s5Command("admitted")), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
    await waitFor(() => expect(resultValue("evidence")).toBe("PENDING_RUN_EVIDENCE"), READ_WAIT);
    expect(resultValue("run_id")).toBe(`${S5_RUN} · FIXTURE`);
    expect(resultNote("evidence")).toBe("readable after seal");
    expect(resultValue("cancel run")).toBe("NOT_AVAILABLE");
    expect(resultNote("cancel run")).toBe("Stop agent does not cancel the run");
    expect(ctaReason()).toBe(REASON_RUNNING);
    expect(chipText()).toBe("running QuantBT");
    expect(document.querySelector("[data-selected-work]")?.textContent).toContain(S5_RUN);
    expect(document.querySelector("[data-next-line]")?.textContent).toBe("Next: wait for evidence → 05 Read");
    await waitFor(() => expect(document.querySelector("[data-open-progress]")?.getAttribute("data-open-progress")).toBe(`/research/quantbt/runs/${S5_RUN}/progress`) /* S12-P4A: a navigation.resolve button carrying its resolved path */, READ_WAIT);
    /* Live region: the receipt once, the admission once, never repeated by later polls. */
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
    expect(live.filter((text) => text.includes(`${S5_CMD} · ADMITTED · ${S5_RUN}`))).toHaveLength(1);
    expect(live.filter((text) => text.includes(`${S5_APV} · 202`))).toHaveLength(1);
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(BATCH_OR_PERFORMANCE);
  });

  it("double click Approve sends one request with one idempotency key (04-A14)", async () => {
    const state = reviewServer();
    let release: () => void = () => undefined;
    state.onApprove = () => {
      state.detail = s5ApprovedDetail("ready");
      state.command = s5Command("ready");
      return json(202, s5Receipt());
    };
    const slow = state.onApprove;
    state.onApprove = (body) =>
      new Promise<Response>((resolve) => {
        release = () => resolve(slow(body));
      }) as unknown as Response;
    await openVerify(state, () => expect(cta().disabled).toBe(false));
    fireEvent.click(cta());
    fireEvent.click(cta());
    await waitFor(() => expect(posts("/approvals")).toHaveLength(1));
    expect(cta().disabled).toBe(true);
    release();
    await waitFor(() => expect(ctaReason()).toBe(REASON_INTENT));
    expect(posts("/approvals")).toHaveLength(1);
  });

  it("S12-P22B F41 a refused preflight wrote no attempt row: no details.gate cell, the code and retry_after stay", async () => {
    const read = s5Command("waiting");
    read.attempts = [];
    await openVerify(approvedServer("waiting", read), () => expect(resultValue("retry_after_seconds")).toBe("600"));
    expect(chipText()).toBe("quota limited");
    expect(resultValue("preflight")).toContain("RESEARCH_PREFLIGHT_UNAVAILABLE");
    expect(document.querySelector('[data-result="details.gate"]')).toBeNull();
    expect(document.body.textContent).not.toContain("gate not published");
  });

  it("S12-P22B F41 an attempt's outcome without details.gate still reads not published, typed", async () => {
    const read = s5Command("waiting");
    read.attempts[0] = { ...read.attempts[0], outcome: { ...read.attempts[0].outcome!, upstream: {}, at_utc_ms: Date.now() } };
    await openVerify(approvedServer("waiting", read), () => expect(resultValue("details.gate")).toBe("not published"));
  });

  it("quota: retry_after_seconds verbatim, retry closed until it passes, never automatic", async () => {
    const read = s5Command("waiting");
    const outcome = read.attempts[0].outcome!;
    read.attempts[0] = { ...read.attempts[0], outcome: { ...outcome, at_utc_ms: Date.now() } };
    /* The CTA reason already holds from the command summary; the preflight row needs the command read (attempts). */
    await openVerify(approvedServer("waiting", read), () => expect(resultValue("preflight")).toBe("503 RESEARCH_PREFLIGHT_UNAVAILABLE"));
    expect(ctaReason()).toBe(REASON_QUOTA);
    expect(chipText()).toBe("quota limited");
    expect(resultValue("preflight")).toBe("503 RESEARCH_PREFLIGHT_UNAVAILABLE");
    expect(resultValue("details.gate")).toBe("preflight_manifest_quota");
    expect(resultValue("retry_after_seconds")).toBe("600");
    expect(resultNote("retry_after_seconds")).toBe("no automatic retry");
    expect(resultValue("run_id")).toBe("UNBOUND");
    expect(resultNote("run_id")).toBe("no run created");
    expect(stageDetail()).toBe("preflight · JIT at dispatch · 503 · preflight_manifest_quota");
    const retry = screen.getByRole("button", { name: "Retry dispatch" }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    expect(document.body.textContent).toContain("Retry dispatch · retry after TTL · no automatic retry");
    expect(document.querySelector("[data-next-line]")?.textContent).toBe("Next: retry after TTL → 04 Verify");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(posts("/dispatch")).toHaveLength(0);
    expect(posts("/reconcile")).toHaveLength(0);
  });

  it("unknown → at most three automatic reconciles → FOUND shows the same run on header, Results, Context and Activity (04-A03, A08)", async () => {
    const state = approvedServer("unknown");
    let n = 0;
    state.onReconcile = () => {
      n += 1;
      if (n === 1) return json(200, s5Reconcile("UNKNOWN"));
      state.command = s5Command("admitted");
      state.detail = s5ApprovedDetail("admitted");
      state.snapshot = s5Snapshot({ approval: "VALID", command: s5Summary(s5Command("admitted")), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
      return json(200, s5Reconcile("FOUND"));
    };
    await openVerify(state, () => expect(chipText()).not.toBe(""));
    await waitFor(() => expect(resultValue("evidence")).toBe("PENDING_RUN_EVIDENCE"), READ_WAIT);
    expect(resultValue("run_id")).toBe(`${S5_RUN} · FIXTURE`);
    const reconciles = posts("/reconcile");
    expect(reconciles.length).toBeLessThanOrEqual(3);
    expect(reconciles).toHaveLength(2);
    expect(reconciles.map((call) => call.body?.expected_command_seq)).toEqual([3, 3]);
    expect(new Set(reconciles.map((call) => call.body?.idempotency_key)).size).toBe(2);
    expect(document.querySelector("[data-selected-work]")?.textContent).toContain(S5_RUN);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const context = document.querySelector("[data-context-panel]") as HTMLElement;
    expect(rowOf(context, "run")).toContain(S5_RUN);
    expect(rowOf(context, "run")).toContain("PENDING_RUN_EVIDENCE");
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.querySelector("[data-activity-list]")?.textContent).toContain(`reconcile · FOUND · SAME_INTENT_REPLAY · ${S5_RUN}`);
    expect(posts("/dispatch")).toHaveLength(0);
  });

  it("UNKNOWN three times: lookup unavailable · BR-14, Open Run Library, then a manual Reconcile", async () => {
    const state = approvedServer("unknown");
    state.onReconcile = () => json(200, s5Reconcile("UNKNOWN"));
    await openVerify(state, () => expect(chipText()).toBe("submit outcome unknown"));
    await waitFor(() => expect(posts("/reconcile")).toHaveLength(3));
    await waitFor(() => expect(screen.getByRole("button", { name: "Reconcile" })).toBeTruthy());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
    expect(posts("/reconcile")).toHaveLength(3);
    expect(document.querySelector("[data-lookup-unavailable]")?.textContent).toBe(LOOKUP_UNAVAILABLE);
    expect(screen.getByRole("button", { name: "Open Run Library" }).getAttribute("data-nav-target")).toBe("run_library"); // S12-P4A: navigation.resolve
    expect(resultValue("run_id")).toBe("UNBOUND");
    expect(document.body.textContent).not.toMatch(/no run created/);
    fireEvent.click(screen.getByRole("button", { name: "Reconcile" }));
    await waitFor(() => expect(posts("/reconcile")).toHaveLength(4));
  });

  it("rejected shows the native code and message verbatim, no run", async () => {
    /* The chip holds from the summary; the native code and message come from the command read (attempt outcome). */
    await openVerify(approvedServer("failed"), () => expect(resultValue("run")).toBe("422 RESEARCH_PREFLIGHT_REJECTED"));
    expect(chipText()).toBe("run blocked");
    expect(resultValue("run")).toBe("422 RESEARCH_PREFLIGHT_REJECTED");
    expect(resultNote("run")).toBe("The requested spec failed a preflight gate.");
    expect(resultValue("run_id")).toBe("UNBOUND");
    expect(resultNote("run_id")).toBe("no run created");
    expect(document.querySelector("[data-next-line]")?.textContent).toBe("Next: Prepare experiment again → new revision");
  });

  it("Stop agent sends tasks.control STOP only; the run row stays (04-A20, UXB-T060)", async () => {
    await openVerify(approvedServer("admitted"), () => expect(resultValue("run_id")).toBe(`${S5_RUN} · FIXTURE`));
    const before = calls.filter((call) => call.method === "POST").length;
    fireEvent.click(document.querySelector("[data-stop-agent]") as HTMLButtonElement);
    await waitFor(() => expect(posts(`/tasks/${TID}/control`)).toHaveLength(1));
    expect(posts(`/tasks/${TID}/control`)[0].body).toMatchObject({ control: "STOP" });
    const after = calls.filter((call) => call.method === "POST");
    expect(after).toHaveLength(before + 1);
    expect(after.some((call) => call.url.includes("/commands/") || call.url.includes("/experiments"))).toBe(false);
    expect(resultValue("run_id")).toBe(`${S5_RUN} · FIXTURE`);
    expect((document.querySelector("[data-stop-agent]") as HTMLElement).title).toBe("stops the agent reply — does not cancel the run");
  });

  // S12-P7 (DX-335, walk-through #12): a compiled plan that carries refusals reads refused (code verbatim), never "resolve the missing inputs" or "awaiting approval".
  it("incomplete with refusals lists missing inputs and refusals verbatim and reads refused; approve stays closed", async () => {
    const state = reviewServer();
    const plan = s5IncompletePlan();
    state.plans = { [plan.plan_revision_id]: plan };
    state.detail = { ...state.detail, experiment: { ...state.detail.experiment, head_plan_revision_id: plan.plan_revision_id } };
    state.snapshot = s5Snapshot({ plan, approve: { enabled: false, reason_code: "AI_NATIVE_REASON_PLAN_INCOMPLETE" } });
    const refused = "refused · RESEARCH_RUN_CREATE_FORBIDDEN · your role cannot create research runs here · nothing will run";
    await openVerify(state, () => expect(ctaReason()).toBe(refused));
    expect(cta().disabled).toBe(true);
    const card = document.querySelector("[data-verify-card='experiment']") as HTMLElement;
    expect(card.textContent).toContain("RESEARCH_RUN_CREATE_FORBIDDEN · alpha_binding");
    expect(card.textContent).toContain("parameter_space_overrides.entry_z · IMPORTED_PARAMETER_PIN_REQUIRED");
    expect(rowOf(card, "will run")).toBe("nothing yet · INCOMPLETE");
    expect(chipText()).toBe("plan refused");
    expect(ctaReason()).not.toBe(REASON_INCOMPLETE);
    const next = document.querySelector("[data-next-line]")?.textContent ?? "";
    expect(next).toContain("RESEARCH_RUN_CREATE_FORBIDDEN");
    expect(next).not.toMatch(/missing inputs|approve/);
    expect(document.body.textContent).not.toContain("awaiting your approval");
    expect(document.body.textContent).not.toContain("nothing runs until you approve");
  });

  it("an agent DRAFT plan needs Check plan (compiled on your session) before Approve & run (D-7)", async () => {
    const state = reviewServer();
    const draft: AiNativePlanRevision = {
      ...s5ReadyPlan(),
      plan_revision_id: S5_PL_DRAFT,
      seq: 1,
      parent_plan_revision_id: null,
      author: { kind: "AGENT", task_id: TID, turn_id: AGENT_TRN },
      compilation_status: "DRAFT",
      nodes: [],
      execution_manifest_digest: null,
    };
    state.plans = { [S5_PL_DRAFT]: draft, [S5_PL]: s5ReadyPlan() };
    state.detail = { ...state.detail, experiment: { ...state.detail.experiment, head_plan_revision_id: S5_PL_DRAFT } };
    state.snapshot = s5Snapshot({ plan: draft, approve: { enabled: false, reason_code: "AI_NATIVE_REASON_PLAN_INCOMPLETE" } });
    state.onCompile = () => {
      state.detail = s5ReadyDetail();
      state.snapshot = s5Snapshot();
      return json(201, s5ReadyPlan());
    };
    await openVerify(state, () => expect(cta().textContent).toBe("Check plan"));
    expect(cta().title).toBe(CHECK_PLAN_TITLE);
    expect(chipText()).toBe("composing proposal");
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Approve & run"));
    const [compile] = posts(`/experiments/${S5_XPT}/plans`);
    expect(compile.body).toMatchObject({ expected_head_plan_revision_id: S5_PL_DRAFT, spec: draft.spec });
    expect(posts("/approvals")).toHaveLength(0);
  });

  it("a FIXTURE session labels every run, preflight and card row; no batch or performance words in any state", async () => {
    /* run_id holds from the summary; the preflight token comes from the command read (attempts). */
    await openVerify(approvedServer("admitted"), () => expect(resultValue("preflight")).toBe("rpft_sample_probe_0001 · FIXTURE"));
    expect(resultValue("run_id")).toBe(`${S5_RUN} · FIXTURE`);
    expect(document.querySelector("[data-result='run_id'] .v")?.getAttribute("title")).toBe(`${S5_RUN} · from the run authority receipt · FIXTURE`); // PV9 r2: the tooltip carries the label too
    expect(document.querySelector("[data-verify-card='experiment'] [data-card-status]")?.textContent).toBe("approved · FIXTURE");
    expect(document.querySelector("[data-runtime-fixture]")?.textContent).toBe("FIXTURE");
    const budget = document.querySelector("[data-verify-card='budget']") as HTMLElement;
    expect(rowOf(budget, "preflight")).toBe("rpft_sample_probe_0001 · FIXTURE");
    expect(rowOf(budget, "queue")).toBe("NOT_PUBLISHED · BR-12");
    expect(rowOf(budget, "compute")).toBe(`1 new run · ${S5_PROFILE} fixed · 1 trial · probe allowance 1 of 3`);
    expect(document.body.textContent).not.toMatch(BATCH_OR_PERFORMANCE);
    cleanup();
    await openVerify(approvedServer("unknown"), () => expect(chipText()).toBe("submit outcome unknown"));
    expect(document.body.textContent).not.toMatch(BATCH_OR_PERFORMANCE);
  });

  it("flags off: one neutral notice, chat stays usable", async () => {
    const state = reviewServer();
    state.snapshot = s5Snapshot({ plan: null, prepare: false });
    state.extra = (url) =>
      url.startsWith(`${API}/experiments`) ? json(404, { error: { code: "AI_NATIVE_EXPERIMENTS_NOT_ENABLED", message: "off" }, request_id: "r" }) : undefined;
    serve(state);
    renderAt(VERIFY);
    await waitFor(() => expect(document.querySelector("[data-flag-off]")).not.toBeNull());
    expect(cta().disabled).toBe(true);
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
  });
});

/* -------------------------------------------------------- entry actions */

describe("04 entries", () => {
  it("03 Prepare experiment is enabled only with a registered version, posts the reg_ receipt's version and opens 04", async () => {
    const applied = pathAFixture("applied");
    const registered = { ...applied.draft, registration: { state: "DRAFT" as const, alpha_version_id: R3_ALPHA_VERSION, registration_id: R3_REG } };
    const snap = r3Snapshot("PASS", { registered: true });
    const state = reviewServer();
    state.snapshot = { ...snap, available_actions: [...snap.available_actions, affordance({ action_id: "experiments.prepare", target_ref: null, effect_class: "PREPARE_EXPERIMENT" })] };
    state.onCreate = () => {
      state.snapshot = s5Snapshot();
      return json(201, { schema_version: "ai_native.experiment_create.v1", experiment: s5ReadyDetail().experiment, plan_revision: s5ReadyPlan(), replayed: false });
    };
    state.extra = (url, method) => {
      if (method !== "GET") return undefined;
      if (url.startsWith(`${API}/authoring/registrations/`)) return json(200, r3Registration());
      if (url.startsWith(`${API}/drafts/${DFT}/revisions/`)) {
        const id = decodeURIComponent(url.slice(`${API}/drafts/${DFT}/revisions/`.length));
        const doc = applied.revisions.find((item) => item.revision_id === id) ?? draftRevision({ revision_id: id }, S4_SOURCE_CANDIDATE);
        return json(200, doc);
      }
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, url.includes("REFACTOR_PARITY") ? { ...applied.list, items: [] } : applied.list);
      if (url.startsWith(`${API}/drafts/${DFT}`)) return json(200, registered, { ETag: registered.etag });
      const preview = applied.previews.find((item) => url.startsWith(`${API}/previews/${item.preview_id}`));
      if (preview) return json(200, preview);
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, barsPage());
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, marketBinding());
      return undefined;
    };
    serve(state);
    renderAt(refinePath(SID));
    await waitFor(() => expect(cta().textContent).toBe("Prepare experiment"));
    await waitFor(() => expect(cta().disabled).toBe(false));
    fireEvent.click(cta());
    await waitFor(() => expect(posts("/experiments")).toHaveLength(1));
    const [create] = posts("/experiments");
    const receipt = r3Registration();
    expect(create.body).toMatchObject({
      session_id: SID,
      spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: receipt.alpha_id, alpha_version_id: R3_ALPHA_VERSION, digest: receipt.source_digest }, windows: null, random_seed: null, baseline_run_id: null },
    });
    await waitFor(() => expect(document.querySelector("[data-screen='04 Verify with QuantBT']")).not.toBeNull());
    await waitFor(() => expect(cta().textContent).toBe("Approve & run"));
  });

  it("02 Quick QuantBT probe keeps SOURCE_UNBOUND without a registered version, and prepares + opens 04 with one", async () => {
    const plain = pathAFixture("applied");
    const state = reviewServer();
    state.snapshot = { ...plain.snapshot, available_actions: [...plain.snapshot.available_actions, affordance({ action_id: "experiments.prepare", target_ref: null, effect_class: "PREPARE_EXPERIMENT" })] };
    let draft = plain.draft;
    state.onCreate = () => {
      state.snapshot = s5Snapshot();
      return json(201, { schema_version: "ai_native.experiment_create.v1", experiment: s5ReadyDetail().experiment, plan_revision: s5ReadyPlan(), replayed: false });
    };
    state.extra = (url, method) => {
      if (method !== "GET") return undefined;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "month partitions", datasets: [] });
      if (url.startsWith(`${API}/authoring/registrations/`)) return json(200, r3Registration());
      const revision = plain.revisions.find((item) => url === `${API}/drafts/${DFT}/revisions/${item.revision_id}`);
      if (revision) return json(200, revision);
      if (url === `${API}/drafts/${DFT}`) return json(200, draft, { ETag: draft.etag });
      if (url.startsWith(`${API}/proposals/`)) return plain.proposal ? json(200, plain.proposal) : json(404, { error: { code: "PROPOSAL_NOT_READABLE", message: "x" }, request_id: "r" });
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, plain.list);
      const preview = plain.previews.find((item) => url.startsWith(`${API}/previews/${item.preview_id}`));
      if (preview) return json(200, preview);
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, plain.bars);
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, plain.binding);
      if (url.startsWith(`${API}/analyses?`)) return json(200, analysisList([]));
      if (url.includes("/exposures")) return json(200, exposurePage([]));
      return undefined;
    };
    serve(state);
    const first = renderAt(writePath(SID));
    await waitFor(() => expect(document.querySelector("[data-chart-scene]")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    await waitFor(() => expect(document.body.textContent).toContain("Quick QuantBT probe · SOURCE_UNBOUND · no source pinned"));
    first.unmount();

    draft = { ...plain.draft, registration: { state: "DRAFT", alpha_version_id: R3_ALPHA_VERSION, registration_id: R3_REG } };
    renderAt(writePath(SID));
    await waitFor(() => expect(document.querySelector("[data-chart-scene]")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const probe = await waitFor(() => {
      const button = screen.getAllByRole("button", { name: "Quick QuantBT probe" }).find((item) => !(item as HTMLButtonElement).disabled);
      if (!button) throw new Error("probe still disabled");
      return button;
    });
    fireEvent.click(probe);
    await waitFor(() => expect(posts("/experiments")).toHaveLength(1));
    expect(posts("/experiments")[0].body).toMatchObject({ session_id: SID, spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_version_id: R3_ALPHA_VERSION } } });
    await waitFor(() => expect(document.querySelector("[data-screen='04 Verify with QuantBT']")).not.toBeNull());
  });
});

/* ------------------------------------------------- S5-A1 F2 · PV9 findings */

/** The command the server settles on read when its approval expired before anything was sent (DX-160). */
function settledExpired(): AiNativeCommandRead {
  const base = s5Command("failed");
  return {
    ...base,
    reason_code: "APPROVAL_EXPIRED",
    retry_class: "REAUTHORIZE_REQUIRED",
    next_action_ids: ["experiments.approve"],
    attempts: [],
    approval: { ...base.approval, session_id: SID, effective: "EXPIRED" },
    etag: "\"an-command-expired\"",
  };
}

function expiredServer(used: number): Server {
  const read = settledExpired();
  const state = approvedServer("failed", read);
  state.detail = { ...state.detail, approvals: [read.approval], probe_allowance: { used, limit: 3 } };
  const snap = s5Snapshot({ approval: "EXPIRED", command: s5Summary(read), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_EXPIRED" } });
  state.snapshot = { ...snap, axes: { ...snap.axes, experiment: snap.axes.experiment ? { ...snap.axes.experiment, probe_allowance: { used, limit: 3 } } : undefined } };
  return state;
}

/** A probe approval revoked before anything was sent: revoke settles the command FAILED_BEFORE_ADMISSION `APPROVAL_REVOKED`, the approve row reads REVOKED (S12-P29). */
function revokedServer(detail: string | undefined = "approval REVOKED · recompile to approve again"): Server {
  const read = { ...settledExpired(), reason_code: "APPROVAL_REVOKED" };
  read.approval = { ...read.approval, effective: "REVOKED" };
  const state = approvedServer("failed", read);
  state.detail = { ...state.detail, approvals: [read.approval] };
  state.snapshot = s5Snapshot({ approval: "REVOKED", command: s5Summary(read), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED", ...(detail ? { reason_detail: detail } : {}) } });
  return state;
}

describe("04 · a revoked probe (S12-P29)", () => {
  const SENTENCE = "approval REVOKED · recompile to approve again";

  it("revoked before anything was sent is its own view: the chip, the rows and the CTA say revoked, nothing says the run authority blocked it", async () => {
    await openVerify(revokedServer(), () => expect(chipText()).toBe("approval revoked"));
    expect(ctaReason()).toBe(SENTENCE);
    expect(cta().disabled).toBe(true);
    expect(resultValue("approval")).toBe("REVOKED");
    expect(document.querySelector('[data-result="approval"] .n')?.textContent).toBe("nothing was sent · prepare again for a new approval");
    expect(stageDetail()).toBe("run · not attempted — APPROVAL_REVOKED · nothing was sent");
    expect(document.body.textContent).not.toContain("run blocked");
    expect(document.body.textContent).not.toContain("status not published");
    expect(document.body.textContent).not.toContain("Review remaining work");
    expect(document.body.textContent).not.toContain("APPROVAL_EXPIRED · Prepare experiment again");
  });

  it("a genuine run-authority rejection stays a rejection after a revoke", async () => {
    const read = s5Command("failed");
    read.approval = { ...read.approval, session_id: SID, effective: "REVOKED" };
    const state = approvedServer("failed", read);
    state.detail = { ...state.detail, approvals: [read.approval] };
    state.snapshot = s5Snapshot({ approval: "REVOKED", command: s5Summary(read), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED", reason_detail: SENTENCE } });
    await openVerify(state, () => expect(chipText()).toBe("run blocked"));
    expect(ctaReason()).toBe(REASON_REJECTED);
    expect(document.body.textContent).not.toContain("Review remaining work");
  });

  it("a request sent before the revoke does not read as approved or as a quota wait, and never as nothing sent", () => {
    const plan = s5ReadyPlan();
    const approval = { ...s5Command("failed").approval, effective: "REVOKED" as const };
    const sent = s5Command("failed").attempts;
    expect(sent.some((attempt) => attempt.sent_at_utc_ms !== null)).toBe(true);
    for (const state of ["READY", "WAITING_RESOURCE"] as const) {
      expect(verifyView({ plan, approval, command: { state, reason_code: null, run_id: null, attempts: sent } })).toBe("revoked");
    }
    expect(verifyView({ plan, approval, command: { state: "ADMITTED", reason_code: null, run_id: "run_1", attempts: sent } })).toBe("running");
    const command = { ...s5Command("failed"), state: "READY" as const, reason_code: null };
    const row = resultRows({ view: "revoked", command, lastReconcile: null })[0];
    expect(row).toMatchObject({ k: "approval", v: "REVOKED" });
    expect(row.note).toContain("sent before the revoke");
    expect(row.note).not.toContain("nothing was sent");
  });

  it("the model: revoked has its words with or without the server's sentence; a rejection never takes them", () => {
    const base = { plan: s5ReadyPlan(), approveBlocked: null, compileBlocked: null, approving: false, compiling: false };
    expect(ctaModel({ ...base, view: "revoked", revoked: SENTENCE }).reason).toBe(SENTENCE);
    expect(ctaModel({ ...base, view: "revoked" }).reason).toBe(REASON_REVOKED);
    expect(ctaModel({ ...base, view: "rejected", revoked: SENTENCE }).reason).toBe(REASON_REJECTED);
    expect(ctaModel({ ...base, view: "expired", revoked: SENTENCE }).reason).toBe("APPROVAL_EXPIRED · Prepare experiment again · new revision");
    expect(nextLine("revoked", base.plan)).toBe("Next: Prepare experiment again → new revision");
    expect(verifyView({ plan: base.plan, approval: { ...s5Command("failed").approval, effective: "REVOKED" }, command: null })).toBe("revoked");
  });
});

describe("04 · PV9 findings (S5-A1 F2)", () => {
  it("#1 a command settled APPROVAL_EXPIRED with nothing sent is the expired view, never a run-authority refusal", async () => {
    expect(expiredUnsent(settledExpired())).toBe(true);
    const sent = settledExpired();
    sent.attempts = s5Command("failed").attempts;
    expect(expiredUnsent(sent)).toBe(false);
    expect(verifyView({ plan: s5ReadyPlan(), approval: sent.approval, command: sent })).toBe("rejected");

    await openVerify(expiredServer(0), () => expect(chipText()).toBe("approval expired"));
    expect(ctaReason()).toBe("APPROVAL_EXPIRED · Prepare experiment again · new revision");
    expect(resultValue("approval")).toBe("APPROVAL_EXPIRED");
    expect(stageDetail()).toBe("run · not attempted — APPROVAL_EXPIRED · nothing was sent");
    expect(document.querySelector("[data-next-line]")?.textContent).toBe("Next: Prepare experiment again → new revision");
    expect(document.querySelector("[data-verify-card='experiment'] [data-card-status]")?.textContent).toBe("approval expired · allowance refunded · FIXTURE");
    const body = document.body.textContent ?? "";
    expect(body.match(/run authority refused|status not published|run blocked/)?.[0] ?? null).toBeNull();
    cleanup();
    await openVerify(expiredServer(1), () => expect(chipText()).toBe("approval expired"));
    expect(document.querySelector("[data-verify-card='experiment'] [data-card-status]")?.textContent).toBe("approval expired · FIXTURE");
  });

  it("#2 a lease-live RECONCILE_NOT_APPLICABLE on an OUTCOME_UNKNOWN command says a dispatch is in flight, and stays until the next answer", async () => {
    const state = approvedServer("unknown");
    state.onReconcile = () => json(409, { error: { code: "RECONCILE_NOT_APPLICABLE", message: "A in-flight command has nothing to reconcile." }, request_id: "r" });
    await openVerify(state, () => expect(document.querySelector("[data-reconcile-refusal]")?.textContent).toBe(EXPERIMENT_COPY.reconcileInFlight));
    expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(EXPERIMENT_COPY.reconcileInFlight);
    await waitFor(() => expect(posts("/reconcile")).toHaveLength(3));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
    expect(document.querySelector("[data-reconcile-refusal]")?.textContent).toBe(EXPERIMENT_COPY.reconcileInFlight);
    expect(document.body.textContent).not.toContain(EXPERIMENT_COPY.notRetryable);
    /* Other screens and states keep the generic sentence. */
    const error = new PortalApiError("x", 409, "RECONCILE_NOT_APPLICABLE", null);
    expect(reconcileRefusalLine(error, "ADMITTED")).toBeNull();
    expect(toAiNativeRefusal(error).message).toBe(EXPERIMENT_COPY.notRetryable);
  });

  it("#3 one run label: the run id reads · FIXTURE on header, stage detail, inspector, @run and Context", async () => {
    expect(runLabel(S5_RUN, "REAL")).toBe(S5_RUN);
    const label = runLabel(S5_RUN, "FIXTURE");
    expect(label).toBe(`${S5_RUN} · FIXTURE`);
    await openVerify(approvedServer("admitted"), () => expect(resultValue("evidence")).toBe("PENDING_RUN_EVIDENCE"));
    expect(document.querySelector("[data-selected-work]")?.textContent).toBe(`selected · ${S5_PL} · ${label}`);
    expect(stageDetail()).toContain(`run · ${label} admitted`);
    const execution = screen.getAllByText("execution", { selector: ".k" })[0].nextElementSibling as HTMLElement;
    expect(execution.textContent).toContain(label);
    expect(execution.getAttribute("title")).not.toContain("no run selected");
    const runChip = screen.getAllByRole("button").find((item) => item.textContent === "@run") as HTMLElement;
    expect(runChip.getAttribute("title")).toContain(`@run → ${label}`);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(rowOf(document.querySelector("[data-context-panel]") as HTMLElement, "run")).toContain(label);
    const text = document.body.textContent ?? "";
    const bare = text.split(S5_RUN).map((part, index, all) => (index < all.length - 1 && !all[index + 1].startsWith(" · FIXTURE") ? part.slice(-60) : null)).filter((part) => part !== null);
    expect(bare).toEqual([]);
  });

  it("#4 Experiment and Budget values wrap; the title starts with the full value", async () => {
    await openVerify(reviewServer(), () => expect(cta().disabled).toBe(false));
    const card = document.querySelector("[data-verify-card='experiment']") as HTMLElement;
    expect(card.classList.contains("an-verify-card")).toBe(true);
    expect(document.querySelector("[data-verify-card='budget']")?.classList.contains("an-verify-card")).toBe(true);
    const counts = within(card).getAllByText("counts", { selector: ".k" })[0].nextElementSibling as HTMLElement;
    expect(counts.getAttribute("title")?.startsWith("planned 1 · reused 0 · admitted 0 · not started 1 · skipped 0 · ")).toBe(true);
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    expect(css).toMatch(/\.an-verify-card \.an-kv \.v,\s*\.an-verify-card \.an-kv \.v\.absent \{\s*white-space: normal;/);
    /* Visual: the header CTA is the solid primary button of the hi-fi. */
    expect(cta().className).toBe("an-btn primary");
  });

  it("cold: no plan shows one typed absence chip, not register / run steps", async () => {
    const state = reviewServer();
    state.snapshot = s5Snapshot({ plan: null });
    state.extra = (url, method) =>
      method === "GET" && url.startsWith(`${API}/experiments?`)
        ? json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"empty\"" })
        : undefined;
    await openVerify(state, () => expect(document.querySelector("[data-verify-picker]")).not.toBeNull());
    const chips = [...document.querySelectorAll("[data-stage-strip] button")].map((item) => item.textContent);
    expect(chips).toEqual(["no plan yet"]);
    expect(stageDetail()).toBe("no plan yet · pick a registered version or Prepare experiment on 03");
    expect(document.body.textContent).not.toMatch(/register NOT_REGISTERED|run · awaiting your approval/);
  });
});

describe("S10-A1 · F9-02 (DX-193): a probe approved while dispatch is paused reads the pause text", () => {
  it("READY · DISPATCH_PAUSED on a probe head says dispatch is paused, never `submitting`", async () => {
    const paused = { ...s5Command("ready"), reason_code: "DISPATCH_PAUSED" } as AiNativeCommandRead;
    await openVerify(approvedServer("ready", paused), () => expect(document.querySelector("[data-entry='experiment'] .txt")).not.toBeNull());
    await waitFor(() => expect(document.querySelector("[data-entry='experiment'] .txt")?.textContent).toMatch(/^Dispatch is paused/));
    expect(document.querySelector("[data-entry='experiment'] .txt")?.textContent).toContain("nothing new is sent until you resume");
  });

  it("READY without a pause keeps the S5 intent text", async () => {
    await openVerify(approvedServer("ready"), () => expect(document.querySelector("[data-entry='experiment'] .txt")).not.toBeNull());
    expect(document.querySelector("[data-entry='experiment'] .txt")?.textContent).not.toMatch(/Dispatch is paused/);
  });
});

describe("S10-A1 · F8-06: the agent's EXPERIMENT_PLAN cards render on 04 from the conversation", () => {
  it("renders each plan card verbatim once, marked `on screen` when it is the revision 04 reads", async () => {
    const state = approvedServer("ready");
    const card = {
      kind: "EXPERIMENT_PLAN",
      experiment_id: S5_XPT,
      plan_revision_id: S5_PL,
      compilation_status: "READY_TO_APPROVE",
      question: "does the gate change entry timing",
      keeps: ["data", "fees"],
      changes: [],
      will_run: "1 new run",
      counts: { planned_nodes: 1, new_runs: 1, reused_runs: 0 },
      runtime: "FIXTURE",
    };
    const completed = { ...ev("tool.call.completed", { tool_call_id: "tc_s10_plan", name: "experiments.prepare", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: "x", card }, 4), turn_id: AGENT_TRN, attempt_id: ATT };
    state.extra = (url) =>
      url.includes("/activity") ? json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [completed, { ...completed, sequence: 5 }], next_after_seq: null, has_more: false, event_cursor: 5, as_of_utc_ms: 1 }) : undefined;
    await openVerify(state, () => expect(document.querySelector("[data-entry='plan-card']")).not.toBeNull());
    expect(document.querySelectorAll("[data-entry='plan-card']")).toHaveLength(1);
    const view = document.querySelector(`[data-plan-card="${S5_PL}"]`) as HTMLElement;
    await waitFor(() => expect(view.textContent).toContain("on screen"), READ_WAIT);
    expect(view.textContent).toContain("does the gate change entry timing");
    expect(view.textContent).toContain("planned 1 · new runs 1 · reused 0");
    expect(rowOf(view, "changes")).toBe("nothing named");
  });
});
