/**
 * S6-A1 · screen 04 Verify with QuantBT, batch: the business states of spec
 * 04 §3 A2 / A3 / A6 / A7, §8.3 `agent` / `recover`, §9 as server payloads
 * (S6-B1 samples verbatim, re-keyed where a test walks from one sample to the
 * next; routes 12–15 stubbed on the frozen contract while S6-B2 builds them):
 * review → Approve batch → first node deferred, nothing submitted (04-A02);
 * Run the rest one POST per click, closed while pacing (Q-01); VS-C recover:
 * unknown → ≤ 3 reconciles → the same run on header, card, Results, Context
 * (04-A03, A08) → EXPIRED → Review remaining work → new revision → approve,
 * carried and reused keys unchanged (04-A17, UXB-T049); counts never
 * double-count (04-A13); steer → new revision + new approval (04-A11, A6);
 * reuse unavailable offers no fresh run (04-A12); pause receipt with the run
 * in flight, resume never dispatches (04-A16); revoke behind a confirm;
 * cancel per affordance with the upstream answer verbatim (Q-05); explicit
 * selection + `Pinned to run …` (UXB-T013, T014); run budget 409 facts
 * (HF-V11-26); Stop agent = tasks.control only (04-A20); FIXTURE labels;
 * batch flag off; the live region says each transition once.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AiNativeModule } from "../AiNativeModule";
import { BATCH_COPY } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeApproval, AiNativeCommandReconcileResult, AiNativeCommandRead, AiNativeCommandSummary, AiNativeControlReceipt, AiNativeExperimentDetail, AiNativePlanRevision, AiNativeRevokeReceipt, SessionSnapshot } from "../api/types";
import { verifyPath } from "../routes";
import { reasonText } from "../state/axes";
import { CANCEL_LINE, REASON_INCOMPLETE, utcTime, VERIFY_TIMING } from "../state/verify";
import {
  APPROVE_BATCH_TITLE,
  batchCountsLine,
  batchView,
  CANCEL_REASON,
  CANCEL_UNKNOWN,
  DISPATCH_IN_FLIGHT,
  executeNodeIds,
  NEXT_REVIEW_REMAINING,
  NEXT_WAIT_WORKER,
  nodeView,
  pacingLine,
  reviewRemainingTitle,
  revokeScope,
  STAGE_WAITING,
  STEER_FIRST_TITLE,
  STEER_ONLY_TITLE,
  WAITING_NOTHING,
} from "../state/verifyBatch";
import {
  json,
  listPage,
  r3Sources,
  s5Sample,
  s6CancelReceipt,
  s6Detail,
  s6DispatchResult,
  s6Node,
  s6PlanOf,
  s6Read,
  s6ReadyPlan,
  s6ResumeReceipt,
  s6Snapshot,
  s6WaitingOnReady,
  session,
  SID,
  TID,
} from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const VERIFY = verifyPath(SID);
const COMMAND_DELAY_MS = Number(process.env.VERIFY_COMMAND_DELAY_MS ?? "0");
const READ_WAIT = { timeout: 1500 + 3 * COMMAND_DELAY_MS };
/* Batch views never claim fairness, a queue position, an automatic continuation or a performance number. */
const FORBIDDEN = /\bfair\b|queue position|will continue|continues by itself|\bautomatic\b|1 ahead|PnL|Sharpe|profit factor|drawdown|win rate|TradingView|\bPine\b|QuantView/i;

type Body = Record<string, unknown> | undefined;
type Call = { url: string; method: string; body: Body };
let calls: Call[] = [];

interface Server {
  detail: AiNativeExperimentDetail;
  plans: Record<string, AiNativePlanRevision>;
  commands: Record<string, AiNativeCommandRead>;
  snap: Parameters<typeof s6Snapshot>[2];
  post: (path: string, body: Body) => Response | Promise<Response> | undefined;
}

let server: Server;

function makeServer(detail: AiNativeExperimentDetail, plan: AiNativePlanRevision, snap: Server["snap"] = {}): Server {
  return { detail, plans: { [plan.plan_revision_id]: plan }, commands: {}, snap, post: () => undefined };
}

function headPlan(): AiNativePlanRevision {
  return server.plans[server.detail.experiment.head_plan_revision_id as string];
}

function snapshotFor(url: string): SessionSnapshot {
  const query = new URL(url, "http://localhost").searchParams;
  const nodeId = query.get("node_id");
  return s6Snapshot(server.detail, headPlan(), { ...server.snap, ...(nodeId ? { nodeId, explicit: true } : {}) });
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
      const xpt = s.detail.experiment.experiment_id;
      if (url.includes("/snapshot")) return json(200, snapshotFor(url));
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (method === "POST") {
        if (url === `${API}/tasks/${TID}/control`) {
          return json(200, { schema_version: "ai_native.task_control.v1", task: { task_id: TID, session_id: SID, kind: "CHAT", state: "STOPPED", state_reason: "USER_STOP", binding: { kind: "NONE" }, created_at_utc_ms: 1, updated_at_utc_ms: 2, stopped_at_utc_ms: 2 }, applied: true, reason_code: null, replayed: false });
        }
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
        if (COMMAND_DELAY_MS > 0) await new Promise((resolve) => setTimeout(resolve, COMMAND_DELAY_MS));
        const id = decodeURIComponent(url.slice(`${API}/commands/`.length));
        const current = server.commands[id];
        return current ? json(200, current, { ETag: current.etag }) : json(404, { error: { code: "COMMAND_NOT_READABLE", message: "x" }, request_id: "r" });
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

async function openVerify(state: Server, until: () => void) {
  serve(state);
  const utils = renderAt(VERIFY);
  await waitFor(until, READ_WAIT);
  return utils;
}

const cta = () => document.querySelector("[data-header-cta] button") as HTMLButtonElement;
const ctaReason = () => document.querySelector("[data-header-cta] [data-reason]")?.textContent ?? "";
const chipText = () => document.querySelector("[data-activity-chip]")?.textContent ?? "";
const stageDetail = () => document.querySelector("[data-stage-detail]")?.textContent ?? "";
const nextLine = () => document.querySelector("[data-next-line]")?.textContent ?? "";
const resultValue = (key: string) => document.querySelector(`[data-result="${key}"] .v`)?.textContent ?? null;
const resultNote = (key: string) => document.querySelector(`[data-result="${key}"] .n`)?.textContent ?? null;
const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));
const allPosts = () => calls.filter((call) => call.method === "POST");
const runRest = () => document.querySelector("[data-run-rest]") as HTMLButtonElement | null;
const runRestReason = () => document.querySelector("[data-run-rest-reason]")?.textContent ?? null;
const row = (nodeKey: string) => document.querySelector(`[data-node-row="${nodeKey}"]`) as HTMLElement;
const cells = (nodeKey: string) => [...row(nodeKey).querySelectorAll("td")].map((cell) => cell.textContent ?? "");
const card = () => document.querySelector("[data-verify-card='experiment']") as HTMLElement;

function kv(scope: HTMLElement, key: string): string {
  const found = within(scope).getAllByText(key, { selector: ".k" })[0].parentElement as HTMLElement;
  return (found.querySelector(".v") as HTMLElement).textContent ?? "";
}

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

async function settle(ms = 150) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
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

/* ------------------------------------------------------------- the data */

const nodeOf = (detail: AiNativeExperimentDetail, key: string) => (detail.head_nodes ?? []).find((node) => node.node_key === key) as NonNullable<AiNativeExperimentDetail["head_nodes"]>[number];

/** VS-C before the reconcile: batch-recover with a.w1 OUTCOME_UNKNOWN and the approval still VALID. */
function recoverBefore() {
  const rec = s6Detail("batch-recover");
  const admitted = rec.commands[0];
  const valid: AiNativeApproval = { ...rec.approvals[0], effective: "VALID" };
  const unknown: AiNativeCommandSummary = { ...admitted, state: "OUTCOME_UNKNOWN", run_id: null, link_verified: false, seq: 3, retry_class: "RECONCILE_FIRST", next_action_ids: ["commands.reconcile"] };
  const aw1 = nodeOf(rec, "a.w1");
  const detail: AiNativeExperimentDetail = {
    ...rec,
    approvals: [valid],
    commands: [unknown],
    head_nodes: (rec.head_nodes ?? []).map((node) =>
      node.node_key === "a.w1" ? s6Node(node, { state: "OUTCOME_UNKNOWN", command: unknown }) : node.disposition === "EXECUTE" ? s6Node(node, { state: "READY", reason_code: null }) : node,
    ),
    counts: { ...(rec.counts as NonNullable<typeof rec.counts>), admitted_new_runs: 0, unresolved_nodes: 1 },
    task_state: "RUNNING",
    task_reason_code: null,
    attention: [{ node_id: aw1.node_id, reason_code: "OUTCOME_UNKNOWN", next_action_ids: ["commands.reconcile"] }],
    etag: "\"s6-recover-before\"",
  };
  return { rec, admitted, valid, unknown, detail, plan: s6PlanOf(rec) };
}

// S9-F12 (F12-A1-7): fixture ids of the contract's shape `<prefix>_[a-z2-7]{20}` (24 characters); they were 23.
const RECONCILE_ID = (n: number) => `rcl_batchscreenaaaaaaaa${String.fromCharCode(97 + n)}`;
const REMAINING_APPROVAL_ID = "apv_screenremainingaaaaa";
const REMAINING_COMMAND_ID = "cmd_screenremainingaaaaa";
// end S9-F12

function reconcileAnswer(command: AiNativeCommandSummary, answer: "FOUND" | "UNKNOWN", n: number): AiNativeCommandReconcileResult {
  return {
    schema_version: "ai_native.command_reconcile.v1",
    reconcile: {
      reconcile_id: RECONCILE_ID(n), // S9-F12
      command_id: command.command_id,
      method: answer === "FOUND" ? "SAME_INTENT_REPLAY" : "COMMAND_LOOKUP",
      answer,
      created_on_reconcile: false,
      attempt_id: null,
      run_id: answer === "FOUND" ? command.run_id : null,
      reason_code: answer === "FOUND" ? null : "LOOKUP_UNAVAILABLE_BR14",
      at_utc_ms: 1790900001000 + n,
    },
    command,
    replayed: false,
  };
}

/* ------------------------------------------------------------ pure parts */

// S9-F12 (F12-A1-7)
describe("04 batch fixture ids", () => {
  it("match the contract id patterns (`^rcl_|apv_|cmd_[a-z2-7]{20}$`, `^ainl\\.cmd_…`)", () => {
    for (let n = 0; n < 26; n += 1) expect(RECONCILE_ID(n)).toMatch(/^rcl_[a-z2-7]{20}$/);
    expect(REMAINING_APPROVAL_ID).toMatch(/^apv_[a-z2-7]{20}$/);
    expect(REMAINING_COMMAND_ID).toMatch(/^cmd_[a-z2-7]{20}$/);
    expect(`ainl.${REMAINING_COMMAND_ID}`).toMatch(/^ainl\.cmd_[a-z2-7]{20}$/);
  });
});
// end S9-F12

describe("04 batch selectors", () => {
  it("never double-counts: seven parts sum to planned, extra parts only when non-zero (04-A13, D-13)", () => {
    for (const sample of ["batch-ready", "batch-agent-waiting", "batch-recover", "batch-paused", "batch-revoked"] as const) {
      const counts = s6Detail(sample).counts as NonNullable<AiNativeExperimentDetail["counts"]>;
      expect(counts.reused_nodes + counts.admitted_new_runs + counts.not_started_nodes + counts.skipped_nodes + counts.unresolved_nodes + counts.failed_nodes).toBe(counts.planned_nodes);
    }
    expect(batchCountsLine(s6Detail("batch-recover").counts as NonNullable<AiNativeExperimentDetail["counts"]>)).toBe("planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0");
    expect(batchCountsLine(s6Detail("batch-paused").counts as NonNullable<AiNativeExperimentDetail["counts"]>)).toBe("planned 6 · reused 2 · admitted 0 · not started 3 · skipped 0 · unresolved 1");
  });

  it("derives the batch and node states from server facts only", () => {
    const waiting = s6Detail("batch-agent-waiting");
    const aw1 = nodeOf(waiting, "a.w1");
    expect(nodeView(aw1, aw1.command)).toBe("waiting");
    expect(nodeView(nodeOf(waiting, "a.w2"), null)).toBe("reused");
    expect(nodeView(nodeOf(waiting, "b.w1"), null)).toBe("ready");
    const plan = s6PlanOf(waiting);
    expect(batchView({ plan, approval: waiting.approvals[0], detail: waiting, selected: "waiting" })).toBe("waiting");
    const rec = s6Detail("batch-recover");
    expect(batchView({ plan: s6PlanOf(rec), approval: rec.approvals[0], detail: rec, selected: "planned" })).toBe("recover");
    const revoked = s6Detail("batch-revoked");
    expect(nodeView(nodeOf(revoked, "a.w1"), nodeOf(revoked, "a.w1").command)).toBe("planned"); // our own gate, nothing sent: never "rejected"
    expect(batchView({ plan: s6PlanOf(revoked), approval: revoked.approvals[0], detail: revoked, selected: "planned" })).toBe("revoked");
    const paused = s6Detail("batch-paused");
    expect(batchView({ plan: s6PlanOf(paused), approval: paused.approvals[0], detail: paused, selected: "intent" })).toBe("paused");
    expect(executeNodeIds(s6ReadyPlan())).toHaveLength(4);
    expect(revokeScope(waiting.head_nodes ?? []).stops.map((node) => node.node_key)).toEqual(["a.w1", "b.w1", "b.w2", "b.w3"]);
    expect(pacingLine(["rrun_x"], 1)).toBe("serial on 1 heavy slot · rrun_x still active");
    /* Route 12 409 `active_run_ids: []`: a dispatch in flight, no run id (S6-B2 DX 3). */
    expect(pacingLine([], 1)).toBe(`serial on 1 heavy slot · ${DISPATCH_IN_FLIGHT}`);
    /* Approve while paused (S6-B2 F1): the first command stays READY with the pause reason: the `agent` waiting view, never a failure. */
    const deferred = s6Node(aw1, { state: "READY", reason_code: "DISPATCH_PAUSED", command: { ...(aw1.command as AiNativeCommandSummary), state: "READY", reason_code: "DISPATCH_PAUSED" } });
    expect(nodeView(deferred, deferred.command)).toBe("waiting");
    expect(aiNativeKeys.selectionSnapshot("u1", "ws1", SID, "v1", "xpt_1", "nod_1").slice(0, 3)).toEqual(["ai-native", "u1", "ws1"]);
  });
});

/* ---------------------------------------------------------------- screen */

describe("04 batch", () => {
  it("review → Approve batch → the first node waits (pacing), nothing submitted, no run text (04-A02, agent view)", async () => {
    const ready = s6Detail("batch-ready");
    const plan = s6ReadyPlan();
    const waiting = s6WaitingOnReady();
    const state = makeServer(ready, plan);
    state.post = (path) => {
      if (path !== `/experiments/${ready.experiment.experiment_id}/approvals`) return undefined;
      state.detail = waiting.detail;
      return json(202, waiting.receipt);
    };
    await openVerify(state, () => expect(cta().disabled).toBe(false));
    expect(cta().textContent).toBe("Approve batch");
    expect(cta().title).toBe(APPROVE_BATCH_TITLE);
    expect(cta().className).toBe("an-btn primary");
    expect(chipText()).toBe("awaiting approval");
    expect(kv(card(), "counts")).toBe("planned 6 · reused 2 · admitted 0 · not started 4 · skipped 0");
    expect(kv(card(), "will run")).toBe("4 new runs · 2 reused · fixed windows w1 · w2 · w3 · no folds · 1 trial each");
    expect(document.querySelector("[data-batch-nodes] caption")?.textContent).toContain("6 nodes · one trial each · fixed windows · no folds");
    expect(cells("a.w2")[5]).toBe("rrun_22222222222222222222222222222222 · reused");
    expect(cells("a.w1")[3]).toBe("NEW_QUANTBT_RUN");
    expect(document.querySelector("[data-batch-plan-json] pre")?.textContent).toContain("\"kind\": \"FIXED_WINDOW_BATCH\"");
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
    const live = recordLive();

    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Batch approved"));
    const [approve] = posts(`/experiments/${ready.experiment.experiment_id}/approvals`);
    expect([...(approve.body?.node_ids as string[])].sort()).toEqual([...executeNodeIds(plan)].sort());
    expect(approve.body).not.toHaveProperty("approved_by");
    const approval = waiting.detail.approvals[0];
    await waitFor(() => expect(chipText()).toBe("waiting for resource"));
    expect(cta().disabled).toBe(true);
    expect(ctaReason()).toBe(`approved ${utcTime(approval.issued_at_utc_ms)} · VALID until ${utcTime(approval.expires_at_utc_ms)}`);
    expect(stageDetail()).toBe(STAGE_WAITING);
    expect(resultValue("run_id")).toBe("UNBOUND");
    expect(resultNote("run_id")).toBe(WAITING_NOTHING);
    expect(resultValue("effective")).toBe(`VALID until ${utcTime(approval.expires_at_utc_ms)}`);
    expect(resultNote("approval")).toBe("record · one per batch");
    expect(nextLine()).toBe(NEXT_WAIT_WORKER);
    expect(kv(document.querySelector("[data-verify-card='budget']") as HTMLElement, "queue")).toBe("NOT_PUBLISHED · BR-12");
    expect(cells("b.w1")[5]).toBe("UNBOUND");
    expect(cells("a.w1")[4]).toBe("READY · PACING_RUN_ACTIVE");
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
    await settle();
    const said = live.filter((text) => text.includes(`${approval.approval_id} · 202 · dispatch intent · not a run`));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("deferred a w1 PACING_RUN_ACTIVE");
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
  });

  it("Run the rest: one POST per click, a 202 intent for that node, then closed while pacing (Q-01)", async () => {
    const waiting = s6WaitingOnReady();
    const plan = s6ReadyPlan();
    const state = makeServer(waiting.detail, plan);
    const aw1 = nodeOf(waiting.detail, "a.w1");
    const sent: AiNativeCommandSummary = { ...(aw1.command as AiNativeCommandSummary), state: "DISPATCHING", seq: 2, reason_code: null, next_action_ids: [], updated_at_utc_ms: 1790900000100 };
    let release: () => void = () => undefined;
    state.post = (path) => {
      if (path !== `/experiments/${waiting.detail.experiment.experiment_id}/dispatch`) return undefined;
      return new Promise<Response>((resolve) => {
        release = () => {
          state.detail = {
            ...waiting.detail,
            commands: [sent],
            head_nodes: (waiting.detail.head_nodes ?? []).map((node) => (node.node_key === "a.w1" ? s6Node(node, { state: "DISPATCHING", reason_code: null, command: sent }) : node)),
            counts: { ...(waiting.detail.counts as NonNullable<AiNativeExperimentDetail["counts"]>), not_started_nodes: 3, unresolved_nodes: 1 },
            task_state: "RUNNING",
            task_reason_code: null,
            attention: [],
            etag: "\"s6-dispatched\"",
          };
          state.commands[sent.command_id] = s6Read(sent, waiting.detail.approvals[0], "dispatching");
          resolve(json(202, s6DispatchResult(waiting.detail.approvals[0], sent, plan)));
        };
      });
    };
    await openVerify(state, () => expect(runRest()?.disabled).toBe(false));
    const live = recordLive();
    fireEvent.click(runRest() as HTMLButtonElement);
    fireEvent.click(runRest() as HTMLButtonElement);
    await waitFor(() => expect(posts("/dispatch")).toHaveLength(1));
    expect(runRest()?.disabled).toBe(true);
    expect(posts("/dispatch")[0].body).toMatchObject({ plan_revision_id: plan.plan_revision_id });
    expect(typeof posts("/dispatch")[0].body?.idempotency_key).toBe("string");
    release();
    await waitFor(() => expect(runRestReason()).toBe("serial on 1 heavy slot · a w1 DISPATCHING still active"), READ_WAIT);
    expect(runRest()?.disabled).toBe(true);
    expect(cells("a.w1")[5]).toBe("run · 202 · dispatch intent · not a run · admission next");
    expect(stageDetail()).toBe("run · 202 · dispatch intent · not a run · admission next");
    expect(resultValue("dispatch")).toBe("202 · dispatch intent");
    fireEvent.click(runRest() as HTMLButtonElement);
    await settle();
    expect(posts("/dispatch")).toHaveLength(1);
    expect(live.filter((text) => text.includes("a w1 · 202 · dispatch intent · not a run"))).toHaveLength(1);
    /* The node's move to DISPATCHING is the dispatch receipt's own effect: said once, inside the receipt line. */
    expect(live.filter((text) => text.includes("a w1 · DISPATCHING"))).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
  });

  it("VS-C: unknown → ≤ 3 reconciles → same run everywhere → EXPIRED → Review remaining work → approve keeps carried and reused keys (04-A03, A05, A08, A17)", async () => {
    const { rec, admitted, valid, unknown, detail, plan } = recoverBefore();
    const state = makeServer(detail, plan);
    state.commands[unknown.command_id] = s6Read(unknown, valid, "unknown");
    const remaining = s5Sample<AiNativePlanRevision>("batch-remaining", "aiNativeRemainingPlanV1");
    let n = 0;
    state.post = (path, body) => {
      if (path === `/commands/${unknown.command_id}/reconcile`) {
        n += 1;
        if (n === 1) return json(200, reconcileAnswer(unknown, "UNKNOWN", n));
        const found = reconcileAnswer(admitted, "FOUND", n);
        state.detail = rec;
        state.commands[admitted.command_id] = { ...s6Read(admitted, rec.approvals[0], "admitted"), reconciles: [found.reconcile] };
        return json(200, found);
      }
      if (path === `/experiments/${rec.experiment.experiment_id}/remaining-plan`) {
        expect(body).toMatchObject({ expected_head_plan_revision_id: plan.plan_revision_id });
        state.plans[remaining.plan_revision_id] = remaining;
        state.detail = {
          ...rec,
          experiment: { ...rec.experiment, head_plan_revision_id: remaining.plan_revision_id },
          head_nodes: remaining.nodes.map((node) => ({
            ...node,
            state: node.disposition === "CARRIED" ? "ADMITTED" : node.disposition === "REUSE" ? "REUSED" : "PLANNED",
            reason_code: null,
            command: node.disposition === "CARRIED" ? admitted : null,
          })),
          task_state: "WAITING_APPROVAL",
          task_reason_code: null,
          attention: [],
          etag: "\"s6-remaining\"",
        };
        return json(201, remaining);
      }
      if (path === `/experiments/${rec.experiment.experiment_id}/approvals`) {
        const approval: AiNativeApproval = { ...rec.approvals[0], approval_id: REMAINING_APPROVAL_ID /* S9-F12 */, plan_revision_id: remaining.plan_revision_id, node_ids: body?.node_ids as string[], effective: "VALID" };
        const bw1 = remaining.nodes.find((node) => node.node_key === "b.w1") as AiNativePlanRevision["nodes"][number];
        const command: AiNativeCommandSummary = { ...admitted, command_id: REMAINING_COMMAND_ID /* S9-F12 */, node_id: bw1.node_id, approval_id: approval.approval_id, client_intent_id: `ainl.${REMAINING_COMMAND_ID}`, state: "READY", seq: 1, run_id: null, link_verified: false, next_action_ids: [] };
        state.detail = { ...state.detail, approvals: [...rec.approvals, approval], commands: [admitted, command], head_nodes: (state.detail.head_nodes ?? []).map((node) => (node.node_id === bw1.node_id ? { ...node, state: "READY", command } : node.disposition === "EXECUTE" ? { ...node, state: "READY" } : node)), etag: "\"s6-reapproved\"" };
        return json(202, { schema_version: "ai_native.approval_receipt.v1", label: "202 · dispatch intent · not a run", approval, command, run: null, dispatch: { outcome: "NOT_STARTED", reason_code: null }, replayed: false, batch: { executable_nodes: 3, dispatched_node_ids: [], deferred: [] } });
      }
      return undefined;
    };
    await openVerify(state, () => expect(chipText()).toBe("submit outcome unknown"));
    await waitFor(() => expect(posts("/reconcile")).toHaveLength(2), READ_WAIT);
    await settle();
    expect(posts("/reconcile").length).toBeLessThanOrEqual(3);
    expect(posts("/reconcile").map((call) => call.body?.expected_command_seq)).toEqual([3, 3]);
    await waitFor(() => expect(chipText()).toBe("awaiting approval"), READ_WAIT);
    const run = admitted.run_id as string;
    /* Select a w1 explicitly (snapshot query): header, card, Results and Context read the same run. */
    fireEvent.click(document.querySelector("[data-select-node='a.w1']") as HTMLButtonElement);
    await waitFor(() => expect(resultValue("run_id")).toBe(run), READ_WAIT);
    expect(calls.some((call) => call.url.includes(`node_id=${nodeOf(rec, "a.w1").node_id}`))).toBe(true);
    expect(document.querySelector("[data-selected-work]")?.textContent).toBe(`selected · ${plan.plan_revision_id} · a w1 · ${run}`);
    expect(resultValue("selected")).toBe("a w1 · node 1 of 6");
    await waitFor(() => expect(kv(card(), "admitted")).toBe(`a w1 · ${run} · RUNNING`), READ_WAIT);
    expect(kv(card(), "not started")).toBe("b w1 · b w2 · b w3");
    expect(document.querySelector("[data-entry='experiment'] .txt")?.textContent).toContain(`Reconciled: a w1 was admitted as ${run}.`);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(kv(document.querySelector("[data-context-panel]") as HTMLElement, "run")).toBe(`${run} · a w1 · RUNNING · PENDING_RUN_EVIDENCE`);
    fireEvent.click(screen.getByRole("tab", { name: "Conversation" }));
    /* EXPIRED: the admitted run stays tracked, the not-started nodes need a new approval. */
    const expired = rec.approvals[0];
    expect(resultValue("approval")).toBe(`approved ${utcTime(expired.issued_at_utc_ms)} · EXPIRED ${utcTime(expired.expires_at_utc_ms)}`);
    expect(resultNote("approval")).toBe("3 not started are blocked");
    expect(cta().textContent).toBe("Review remaining work");
    expect(cta().title).toBe(reviewRemainingTitle(3));
    expect(cta().disabled).toBe(false);
    expect(runRest()?.disabled).toBe(true);
    expect(runRestReason()).toBe("APPROVAL_EXPIRED");
    expect(nextLine()).toBe(NEXT_REVIEW_REMAINING);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.querySelector("[data-activity-list]")?.textContent).toContain(`3 not started · approval expired ${utcTime(expired.expires_at_utc_ms)} · review remaining work`);
    fireEvent.click(screen.getByRole("tab", { name: "Conversation" }));
    expect(document.body.textContent).not.toMatch(FORBIDDEN);

    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Approve batch"), READ_WAIT);
    expect(cells("a.w1")[3]).toContain("carried · same command key");
    expect(cells("a.w1")[5]).toBe(run);
    expect(cells("a.w2")[5]).toBe("rrun_22222222222222222222222222222222 · reused");
    expect(cells("a.w3")[5]).toBe("rrun_33333333333333333333333333333333 · reused");
    fireEvent.click(cta());
    await waitFor(() => expect(posts("/approvals")).toHaveLength(1));
    const executes = remaining.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id).sort();
    expect([...(posts("/approvals")[0].body?.node_ids as string[])].sort()).toEqual(executes);
    await waitFor(() => expect(cta().textContent).toBe("Batch approved"), READ_WAIT);
    expect(cells("a.w1")[5]).toBe(run);
    expect(cells("a.w2")[5]).toBe("rrun_22222222222222222222222222222222 · reused");
    expect(posts("/dispatch")).toHaveLength(0);
    expect(posts("/reconcile")).toHaveLength(2);
  });

  it("A3 closing (QE-P20B-unknown-lookup): the attention row's Reconcile follows the server affordance, as the dock's does", async () => {
    const { detail, plan } = recoverBefore();
    const state = makeServer(detail, plan, { patch: { "commands.reconcile": { enabled: false, reason_code: "AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE" } } });
    await openVerify(state, () => expect(document.querySelector("[data-batch-attention] button")).not.toBeNull());
    const attentionReconcile = within(document.querySelector("[data-batch-attention]") as HTMLElement).getByRole("button", { name: "Reconcile" }) as HTMLButtonElement;
    expect(attentionReconcile.disabled).toBe(true);
    expect(document.querySelector("[data-batch-attention]")?.textContent).toContain(reasonText("AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE"));
    fireEvent.click(attentionReconcile);
    await settle();
    expect(posts("/reconcile")).toHaveLength(0);
  });

  it("S12-P29 (F34): a head nobody approved reads `not approved yet` wherever the row draws, never an expiry or a revocation", async () => {
    const ready = s6Detail("batch-ready");
    const [first] = ready.head_nodes ?? [];
    const detail: AiNativeExperimentDetail = { ...ready, attention: [{ node_id: first.node_id, reason_code: "PACING_RUN_ACTIVE", next_action_ids: ["experiments.dispatch_remaining"] }] };
    await openVerify(makeServer(detail, s6ReadyPlan()), () => expect(document.querySelector("[data-batch-attention] .an-reason")).not.toBeNull());
    expect(document.querySelector("[data-batch-attention] .an-reason")?.textContent).toBe("not approved yet");
    expect(runRest()).toBeNull(); // no approval on the head: 04 does not draw Run the rest at all
    expect(document.body.textContent).not.toContain("APPROVAL_EXPIRED");
    expect(document.body.textContent).not.toContain("APPROVAL_REVOKED");
  });

  it("S12-P29: a batch keeps its REVOKED words on the approve block: Review remaining work is a batch control", async () => {
    const ready = s6Detail("batch-ready");
    const approve = { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED" as const, reason_detail: "approval REVOKED · recompile to approve again" };
    await openVerify(makeServer(ready, s6ReadyPlan(), { patch: { "experiments.approve": approve } }), () => expect(ctaReason()).toBe("APPROVAL_REVOKED · Review remaining work · new approval"));
  });

  it("Cheapest check only / first: a new revision with its own digest asks a new approval (04-A11, A6)", async () => {
    const ready = s6Detail("batch-ready");
    const plan = s6ReadyPlan();
    const sample = s5Sample<AiNativePlanRevision>("batch-steer-cheapest-only", "aiNativePlanSteerV1");
    const steered: AiNativePlanRevision = JSON.parse(JSON.stringify(sample).split(sample.experiment_id).join(ready.experiment.experiment_id).split(sample.parent_plan_revision_id as string).join(plan.plan_revision_id));
    const state = makeServer(ready, plan);
    state.post = (path, body) => {
      if (path !== `/experiments/${ready.experiment.experiment_id}/steer`) return undefined;
      if ((body?.steer as { kind: string }).kind !== "CHEAPEST_ONLY") return json(409, { error: { code: "STEER_NOT_APPLICABLE", message: "x" }, request_id: "r" });
      state.plans[steered.plan_revision_id] = steered;
      state.detail = {
        ...ready,
        experiment: { ...ready.experiment, head_plan_revision_id: steered.plan_revision_id },
        head_nodes: steered.nodes.map((node) => ({ ...node, state: node.disposition === "REUSE" ? "REUSED" : node.disposition === "SKIPPED" ? "SKIPPED" : "PLANNED", reason_code: null, command: null })),
        counts: { planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 0, not_started_nodes: 1, skipped_nodes: 3, unresolved_nodes: 0, failed_nodes: 0 },
        etag: "\"s6-steered\"",
      };
      return json(201, steered);
    };
    await openVerify(state, () => expect(cta().disabled).toBe(false));
    const only = document.querySelector("[data-steer='CHEAPEST_ONLY']") as HTMLButtonElement;
    const first = document.querySelector("[data-steer='CHEAPEST_FIRST']") as HTMLButtonElement;
    expect(only.title).toBe(STEER_ONLY_TITLE);
    expect(first.title).toBe(STEER_FIRST_TITLE);
    const live = recordLive();
    fireEvent.click(only);
    await waitFor(() => expect(kv(card(), "plan")).toBe(`READY_TO_APPROVE · ${steered.plan_revision_id} · rev 2`), READ_WAIT);
    expect(posts("/steer")[0].body).toMatchObject({ expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" } });
    expect(cta().textContent).toBe("Approve batch");
    expect(cta().disabled).toBe(false);
    expect(cells("a.w1")[3]).toBe("NEW_QUANTBT_RUN · cheapest check");
    expect(cells("b.w1")[4]).toBe("SKIPPED");
    expect(kv(card(), "counts")).toBe("planned 6 · reused 2 · admitted 0 · not started 1 · skipped 3");
    await waitFor(() => expect(live.join(" | ")).toContain(`${steered.plan_revision_id} · rev 2 · READY_TO_APPROVE · a new revision asks a new approval`));
    expect(posts("/approvals")).toHaveLength(0);
    fireEvent.click(document.querySelector("[data-steer='CHEAPEST_FIRST']") as HTMLButtonElement);
    await waitFor(() => expect(posts("/steer")).toHaveLength(2));
    expect(posts("/steer")[1].body).toMatchObject({ expected_head_plan_revision_id: steered.plan_revision_id, steer: { kind: "CHEAPEST_FIRST" } });
    await waitFor(() => expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(BATCH_COPY.steerNotApplicable));
  });

  it("reuse unavailable: 409 PAUSE_FOR_REVIEW, nothing approved, no fresh run offered (04-A12, UXB-T038)", async () => {
    const ready = s6Detail("batch-ready");
    const state = makeServer(ready, s6ReadyPlan());
    const error = sampleError("batch-reuse-unavailable");
    state.post = (path) => (path.endsWith("/approvals") ? json(error.status, error.body) : undefined);
    await openVerify(state, () => expect(cta().disabled).toBe(false));
    fireEvent.click(cta());
    await waitFor(() => expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(BATCH_COPY.reuseUnavailable));
    expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain("nodes a.w3");
    expect(cta().disabled).toBe(true);
    expect(ctaReason().startsWith("REUSE_UNAVAILABLE · PAUSE_FOR_REVIEW")).toBe(true);
    expect(runRest()).toBeNull();
    const enabled = [...document.querySelectorAll("button")].filter((button) => !(button as HTMLButtonElement).disabled).map((button) => button.textContent ?? "");
    expect(enabled.some((text) => /fresh|Approve batch|Approve & run|Run the rest/i.test(text))).toBe(false);
    fireEvent.click(cta());
    await settle();
    expect(posts("/approvals")).toHaveLength(1);
  });

  it("run budget exhausted: the 409 facts verbatim, no partial approval, no fallback (HF-V11-26)", async () => {
    const ready = s6Detail("batch-ready");
    const state = makeServer(ready, s6ReadyPlan());
    const error = sampleError("batch-run-budget-exhausted");
    state.post = (path) => (path.endsWith("/approvals") ? json(error.status, error.body) : undefined);
    await openVerify(state, () => expect(cta().disabled).toBe(false));
    fireEvent.click(cta());
    await waitFor(() => expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(BATCH_COPY.runBudgetExhausted));
    expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain("run budget reserved 0 · charged 0 · limit 3");
    await settle();
    expect(allPosts().map((call) => call.url)).toEqual([`${API}/experiments/${ready.experiment.experiment_id}/approvals`]);
  });

  it("Pause: the acknowledgment lists the run in flight; Resume re-checks and never dispatches (04-A16, UXB-T048)", async () => {
    const paused = s6Detail("batch-paused");
    const before: AiNativeExperimentDetail = {
      ...paused,
      dispatch_control: { state: "ACTIVE", seq: 0 },
      head_nodes: (paused.head_nodes ?? []).map((node) => (node.reason_code === "DISPATCH_PAUSED" ? s6Node(node, { state: "READY", reason_code: null }) : node)),
      attention: [],
      etag: "\"s6-before-pause\"",
    };
    const plan = s6PlanOf(paused);
    const state = makeServer(before, plan);
    const receipt = s5Sample<AiNativeControlReceipt>("batch-paused", "aiNativeExperimentControlV1");
    state.post = (path, body) => {
      if (path !== `/experiments/${paused.experiment.experiment_id}/controls`) return undefined;
      if (body?.control === "PAUSE_DISPATCH") {
        state.detail = paused;
        return json(200, receipt);
      }
      state.detail = { ...before, dispatch_control: { state: "ACTIVE", seq: 2 } };
      return json(200, s6ResumeReceipt(receipt, "VALID"));
    };
    await openVerify(state, () => expect(cta().textContent).toBe("Batch approved"));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(document.querySelector("[data-control-ack]")?.textContent).toBe(`dispatch PAUSED · ${receipt.control.control_id} · seq 1 · in flight ${receipt.in_flight[0].command_id} DISPATCHING · maybe admitted before the pause`));
    expect(posts("/controls")[0].body).toMatchObject({ control: "PAUSE_DISPATCH", expected_control_seq: 0 });
    await waitFor(() => expect(chipText()).toBe("dispatch paused"), READ_WAIT);
    await waitFor(() => expect((screen.getByRole("button", { name: "Resume" }) as HTMLButtonElement).disabled).toBe(false), READ_WAIT);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(document.querySelector("[data-control-ack]")?.textContent).toContain(`dispatch ACTIVE · ${s6ResumeReceipt(receipt, "VALID").control.control_id} · seq 2 · nothing in flight · approval VALID` /* S10-A1: the C1 route13-resume sample's id */));
    expect(document.querySelector("[data-control-ack]")?.textContent).toContain("nothing dispatched");
    expect(posts("/controls")[1].body).toMatchObject({ control: "RESUME_DISPATCH", expected_control_seq: 1 });
    await settle();
    expect(posts("/dispatch")).toHaveLength(0);
    expect(posts("/approvals")).toHaveLength(0);
    expect(posts(`/tasks/${TID}/control`)).toHaveLength(0);
  });

  it("Revoke approval: a confirm names what stops and what does not; Esc returns focus; undispatched nodes are then blocked (Q-06)", async () => {
    const revoked = s6Detail("batch-revoked");
    const sentNever: AiNativeCommandSummary = { ...revoked.commands[0], state: "READY", reason_code: null, next_action_ids: [], seq: 1 };
    const valid: AiNativeApproval = { ...revoked.approvals[0], effective: "VALID" };
    const before: AiNativeExperimentDetail = {
      ...revoked,
      approvals: [valid],
      commands: [sentNever],
      head_nodes: (revoked.head_nodes ?? []).map((node) => (node.disposition === "EXECUTE" ? s6Node(node, { state: "READY", reason_code: null, command: node.node_key === "a.w1" ? sentNever : null }) : node)),
      revocations: [],
      attention: [],
      task_state: "RUNNING",
      task_reason_code: null,
      etag: "\"s6-before-revoke\"",
    };
    const state = makeServer(before, s6PlanOf(revoked));
    const receipt = s5Sample<AiNativeRevokeReceipt>("batch-revoked", "aiNativeApprovalRevokeV1");
    state.post = (path, body) => {
      if (path !== `/approvals/${valid.approval_id}/revoke`) return undefined;
      expect(body).toHaveProperty("idempotency_key");
      state.detail = revoked;
      return json(200, receipt);
    };
    await openVerify(state, () => expect(cta().textContent).toBe("Batch approved"));
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    fireEvent.click(screen.getByRole("button", { name: "Details ›" }));
    const revoke = await waitFor(() => {
      const button = document.querySelector("[data-revoke]") as HTMLButtonElement | null;
      if (!button || button.disabled) throw new Error("revoke not ready");
      return button;
    });
    revoke.focus();
    fireEvent.click(revoke);
    const dialog = screen.getByRole("dialog", { name: "Revoke approval" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Keep approval");
    expect(dialog.textContent).toContain("stops · 4 undispatched nodes · a w1 · b w1 · b w2 · b w3");
    expect(dialog.textContent).toContain("does not stop · admitted runs (none yet)");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Revoke approval" })).toBeNull();
    expect(document.activeElement).toBe(revoke);
    expect(posts("/revoke")).toHaveLength(0);
    fireEvent.click(revoke);
    fireEvent.click(document.querySelector("[data-confirm-go]") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector("[data-revoke-ack]")?.textContent).toBe(`approval ${valid.approval_id} REVOKED · ${receipt.revocation.revocation_id} · settled ${receipt.settled_command_ids[0]} · admitted runs continue · revoke is not cancel`));
    expect(posts("/revoke")).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Details" }), { key: "Escape" });
    await waitFor(() => expect(chipText()).toBe("approval revoked"), READ_WAIT);
    fireEvent.click(screen.getByRole("tab", { name: "Conversation" }));
    expect(cta().textContent).toBe("Review remaining work");
    expect(runRestReason()).toBe("APPROVAL_REVOKED");
    expect(cells("b.w1")[4]).toBe("PLANNED · REMAINING_SCOPE_APPROVAL_REVOKED");
    expect(nextLine()).toBe(NEXT_REVIEW_REMAINING);
  });

  it("cancel run: the S5 line byte for byte while the server does not offer it; offered → confirm → upstream answer verbatim (Q-05)", async () => {
    const rec = s6Detail("batch-recover");
    const admitted = rec.commands[0];
    const aw1 = nodeOf(rec, "a.w1").node_id;
    const off = makeServer(rec, s6PlanOf(rec), { nodeId: aw1, cancel: null });
    off.commands[admitted.command_id] = s6Read(admitted, rec.approvals[0], "admitted");
    await openVerify(off, () => expect(resultValue("run_id")).toBe(admitted.run_id));
    expect(resultValue("cancel run")).toBe("NOT_AVAILABLE");
    expect(resultNote("cancel run")).toBe("Stop agent does not cancel the run");
    await waitFor(() => expect(document.querySelector("[data-open-progress]")).not.toBeNull());
    // S12-P4A: `open ›` is a navigation.resolve button now (wrapped in its own action span); the row reads the same words.
    expect((document.querySelector("[data-open-progress]")?.closest(".an-verify-actions") as HTMLElement).textContent).toBe(`open ›${CANCEL_LINE}`);
    expect(document.querySelector("[data-cancel-run]")).toBeNull();
    cleanup();

    const on = makeServer(rec, s6PlanOf(rec), { nodeId: aw1, cancel: { enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: undefined } });
    on.commands[admitted.command_id] = s6Read(admitted, rec.approvals[0], "admitted");
    on.post = (path, body) => {
      if (path !== `/commands/${admitted.command_id}/cancel-run`) return undefined;
      expect(body).toMatchObject({ expected_command_seq: admitted.seq, reason: CANCEL_REASON });
      return json(202, s6CancelReceipt(admitted));
    };
    await openVerify(on, () => expect(document.querySelector("[data-cancel-run]")).not.toBeNull());
    const live = recordLive();
    fireEvent.click(document.querySelector("[data-cancel-run]") as HTMLButtonElement);
    const dialog = screen.getByRole("dialog", { name: "Cancel run" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Keep running");
    fireEvent.click(document.querySelector("[data-confirm-go]") as HTMLButtonElement);
    await waitFor(() => expect(resultValue("cancel run")).toBe("CANCEL_REQUESTED"));
    expect(posts("/cancel-run")).toHaveLength(1);
    await waitFor(() => expect(live.join(" | ")).toContain(`cancel run · ${admitted.run_id} · CANCEL_REQUESTED · ${s6CancelReceipt(admitted).cancel_id}` /* S10-A1: the C1 route15-accepted sample's id */));
  });

  it("cancel run 503: the outcome is unknown, Run Progress holds the run state, nothing claimed (S6-B2 DX 7)", async () => {
    const rec = s6Detail("batch-recover");
    const admitted = rec.commands[0];
    const on = makeServer(rec, s6PlanOf(rec), { nodeId: nodeOf(rec, "a.w1").node_id, cancel: { enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: undefined } });
    on.commands[admitted.command_id] = s6Read(admitted, rec.approvals[0], "admitted");
    on.post = (path) => (path === `/commands/${admitted.command_id}/cancel-run` ? json(503, { error: { code: "AI_NATIVE_SESSION_UNAVAILABLE", message: "x" }, request_id: "req_cancel_unknown" }) : undefined);
    await openVerify(on, () => expect(document.querySelector("[data-cancel-run]")).not.toBeNull());
    fireEvent.click(document.querySelector("[data-cancel-run]") as HTMLButtonElement);
    fireEvent.click(document.querySelector("[data-confirm-go]") as HTMLButtonElement);
    await waitFor(() => expect(posts("/cancel-run")).toHaveLength(1));
    fireEvent.click(screen.getByRole("tab", { name: "Conversation" }));
    await waitFor(() => expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(CANCEL_UNKNOWN));
    expect(document.body.textContent).not.toContain("CANCEL_REQUESTED");
  });

  it("Run the rest 409 with no active run id: a dispatch is still in flight, no run id is named (S6-B2 DX 3)", async () => {
    const waiting = s6WaitingOnReady();
    const state = makeServer(waiting.detail, s6ReadyPlan());
    state.post = (path) => (path.endsWith("/dispatch") ? json(409, { error: { code: "DISPATCH_PACING_ACTIVE", message: "x" }, request_id: "req_pacing_empty", details: { active_run_ids: [] } }) : undefined);
    await openVerify(state, () => expect(runRest()?.disabled).toBe(false));
    fireEvent.click(runRest() as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(DISPATCH_IN_FLIGHT));
    expect(document.querySelector("[data-verify-refusal]")?.textContent).not.toMatch(/rrun_/);
  });

  it("selection by snapshot query; Results pinned to another node reads `Pinned to run …`; unpin returns to the selection (UXB-T013, T014)", async () => {
    const rec = s6Detail("batch-recover");
    const admitted = rec.commands[0];
    const state = makeServer(rec, s6PlanOf(rec));
    state.commands[admitted.command_id] = s6Read(admitted, rec.approvals[0], "admitted");
    await openVerify(state, () => expect(resultValue("selected")).toBe("b w1 · node 4 of 6"));
    fireEvent.click(document.querySelector("[data-select-node='a.w2']") as HTMLButtonElement);
    await waitFor(() => expect(resultValue("selected")).toBe("a w2 · node 2 of 6"));
    expect(calls.some((call) => call.url.includes("/snapshot?") && call.url.includes(`experiment_id=${rec.experiment.experiment_id}`) && call.url.includes(`node_id=${nodeOf(rec, "a.w2").node_id}`))).toBe(true);
    expect(resultValue("run_id")).toBe("rrun_22222222222222222222222222222222");
    expect(resultNote("run_id")).toBe("REUSED · COMPLETED");
    expect(document.querySelector("[data-selected-work]")?.textContent).toContain("a w2");
    fireEvent.click(document.querySelector("[data-select-node='a.w1']") as HTMLButtonElement);
    await waitFor(() => expect(resultValue("run_id")).toBe(admitted.run_id), READ_WAIT);
    fireEvent.click(document.querySelector("[data-pin-results]") as HTMLButtonElement);
    fireEvent.click(document.querySelector("[data-select-node='b.w1']") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector("[data-selected-work]")?.textContent).toContain("b w1"));
    expect(document.querySelector("[data-pinned-line]")?.textContent).toBe(`Pinned to run ${admitted.run_id} · a w1`);
    expect(resultValue("selected")).toBe("a w1 · node 1 of 6");
    expect(resultValue("run_id")).toBe(admitted.run_id);
    fireEvent.click(screen.getByRole("button", { name: "Unpin" }));
    expect(resultValue("selected")).toBe("b w1 · node 4 of 6");
    expect(document.querySelector("[data-pinned-line]")).toBeNull();
  });

  it("Stop agent sends tasks.control STOP only; nothing in the batch moves (04-A20, UXB-T060)", async () => {
    const waiting = s6WaitingOnReady();
    await openVerify(makeServer(waiting.detail, s6ReadyPlan()), () => expect(chipText()).toBe("waiting for resource"));
    fireEvent.click(document.querySelector("[data-stop-agent]") as HTMLButtonElement);
    await waitFor(() => expect(posts(`/tasks/${TID}/control`)).toHaveLength(1));
    expect(posts(`/tasks/${TID}/control`)[0].body).toMatchObject({ control: "STOP" });
    expect(allPosts()).toHaveLength(1);
  });

  it("FIXTURE labels every run id; a FIXTURE reuse is NOT_VERIFIED_FIXTURE and keeps the plan INCOMPLETE (BR-77)", async () => {
    const rec = s6Detail("batch-recover");
    const fixture = JSON.parse(JSON.stringify(rec).split("\"REAL\"").join("\"FIXTURE\"")) as AiNativeExperimentDetail;
    const plan = { ...s6PlanOf(fixture), runtime: "FIXTURE" as const };
    const admitted = fixture.commands[0];
    const state = makeServer(fixture, plan, { nodeId: nodeOf(fixture, "a.w1").node_id });
    state.commands[admitted.command_id] = s6Read(admitted, fixture.approvals[0], "admitted");
    const label = `${admitted.run_id} · FIXTURE`;
    await openVerify(state, () => expect(resultValue("run_id")).toBe(label));
    expect(document.querySelector("[data-result='run_id'] .v")?.getAttribute("title")).toBe(`${admitted.run_id} · from the run authority receipt · FIXTURE`); // the S5 F2 #3 rule
    expect(cells("a.w1")[5]).toBe(label);
    expect(cells("a.w2")[5]).toBe("rrun_22222222222222222222222222222222 · FIXTURE · reused");
    expect(document.querySelector("[data-selected-work]")?.textContent).toContain(label);
    const text = document.body.textContent ?? "";
    const bare = text.split(admitted.run_id as string).filter((_, index, all) => index < all.length - 1 && !all[index + 1].startsWith(" · FIXTURE"));
    expect(bare).toEqual([]);
    cleanup();

    const ready = s6Detail("batch-ready");
    const unverified = (node: AiNativePlanRevision["nodes"][number]) =>
      node.reuse ? { ...node, reuse: { ...node.reuse, verification: { ...node.reuse.verification, outcome: "NOT_VERIFIED_FIXTURE" as const, native: { requested_spec_digest: null, alpha_version_id: null, status: null, readiness: null } } } } : node;
    const incomplete: AiNativePlanRevision = { ...s6ReadyPlan(), runtime: "FIXTURE", compilation_status: "INCOMPLETE", execution_manifest_digest: null, nodes: s6ReadyPlan().nodes.map(unverified) };
    const detail: AiNativeExperimentDetail = {
      ...ready,
      head_nodes: (ready.head_nodes ?? []).map((node) => (node.reuse ? { ...unverified(node), state: "PLANNED", reason_code: "NOT_VERIFIED_FIXTURE" } : node)) as AiNativeExperimentDetail["head_nodes"],
      counts: { planned_nodes: 6, reused_nodes: 0, admitted_new_runs: 0, not_started_nodes: 6, skipped_nodes: 0, unresolved_nodes: 0, failed_nodes: 0 },
    };
    await openVerify(makeServer(detail, incomplete), () => expect(ctaReason()).toBe(REASON_INCOMPLETE));
    expect(cta().textContent).toBe("Approve batch");
    expect(cta().disabled).toBe(true);
    expect(card().textContent).toContain("a.w2 · rrun_22222222222222222222222222222222 · FIXTURE · NOT_VERIFIED_FIXTURE");
    expect(cells("a.w2")[4]).toBe("PLANNED · NOT_VERIFIED_FIXTURE");
  });

  it("an agent DRAFT batch needs Check plan; the batch flag off answers 404 and nothing else changes", async () => {
    const ready = s6Detail("batch-ready");
    const plan = s6ReadyPlan();
    const draft: AiNativePlanRevision = { ...plan, plan_revision_id: "pl_screendraftbatchaaaa", author: { kind: "AGENT", task_id: TID, turn_id: "trn_aaaaaaaaaaaaaaaaaaaa" }, compilation_status: "DRAFT", execution_manifest_digest: null };
    const state = makeServer({ ...ready, experiment: { ...ready.experiment, head_plan_revision_id: draft.plan_revision_id } }, draft);
    state.plans[plan.plan_revision_id] = plan;
    state.post = (path, body) => {
      if (path === `/experiments/${ready.experiment.experiment_id}/plans`) {
        expect(body).toMatchObject({ expected_head_plan_revision_id: draft.plan_revision_id, spec: { kind: "FIXED_WINDOW_BATCH" } });
        state.detail = ready;
        return json(201, plan);
      }
      if (path.endsWith("/approvals")) return json(404, { error: { code: "AI_NATIVE_BATCH_NOT_ENABLED", message: "off" }, request_id: "r" });
      return undefined;
    };
    await openVerify(state, () => expect(cta().textContent).toBe("Check plan"));
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Approve batch"), READ_WAIT);
    expect(posts("/approvals")).toHaveLength(0);
    fireEvent.click(cta());
    await waitFor(() => expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(BATCH_COPY.batchNotEnabled));
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
  });
});

/** The `error` block of a B1 error sample (operation, status, body), verbatim. */
function sampleError(sample: string): { operation: string; status: number; body: unknown } {
  const doc = JSON.parse(readFileSync(join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native", "experiments", "samples", `${sample}.json`), "utf8")) as { error: { operation: string; status: number; body: unknown } };
  return doc.error;
}

describe("S10-A1 · BR-78: a node selection is stored for the view context, ids only", () => {
  const stored = (patch: Record<string, unknown>) => ({
    schema_version: "ai_native.view_selection.v1",
    selection_id: "vsl_bflnts4l62duzmcpambi",
    session_id: SID,
    view_context_id: "vc_main",
    seq: 1,
    experiment_id: "xpt_x",
    node_id: "nod_x",
    selected_at_utc_ms: 1790900001000,
    replayed: false,
    ...patch,
  });

  it("POSTs {experiment_id, node_id} on a node click and prints the server's receipt; nothing else is written", async () => {
    const rec = s6Detail("batch-recover");
    const admitted = rec.commands[0];
    const state = makeServer(rec, s6PlanOf(rec));
    state.commands[admitted.command_id] = s6Read(admitted, rec.approvals[0], "admitted");
    state.post = (path) => (path.includes("/view-contexts/") && path.endsWith("/selection") ? json(200, stored({ experiment_id: rec.experiment.experiment_id, node_id: nodeOf(rec, "a.w2").node_id })) : undefined);
    await openVerify(state, () => expect(resultValue("selected")).toBe("b w1 · node 4 of 6"));
    expect(posts("/selection")).toHaveLength(0);
    fireEvent.click(document.querySelector("[data-select-node='a.w2']") as HTMLButtonElement);
    await waitFor(() => expect(posts("/selection")).toHaveLength(1));
    const call = posts("/selection")[0];
    expect(call.url).toMatch(new RegExp(`/sessions/${SID}/view-contexts/[^/]+/selection$`));
    expect(call.body).toEqual({ experiment_id: rec.experiment.experiment_id, node_id: nodeOf(rec, "a.w2").node_id });
    await waitFor(() => expect(document.querySelector("[data-selection-note]")?.textContent).toBe("selection kept for the next turn · vsl_bflnts4l62duzmcpambi · seq 1"));
    expect(allPosts().every((item) => item.url.endsWith("/selection"))).toBe(true);
  });

  it("a flag-off answer stops further selection calls quietly; the client-side selection still moves", async () => {
    const rec = s6Detail("batch-recover");
    const admitted = rec.commands[0];
    const state = makeServer(rec, s6PlanOf(rec));
    state.commands[admitted.command_id] = s6Read(admitted, rec.approvals[0], "admitted");
    state.post = (path) => (path.endsWith("/selection") ? json(409, { error: { code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", message: "x" }, request_id: "r" }) : undefined);
    await openVerify(state, () => expect(resultValue("selected")).toBe("b w1 · node 4 of 6"));
    fireEvent.click(document.querySelector("[data-select-node='a.w2']") as HTMLButtonElement);
    await waitFor(() => expect(resultValue("selected")).toBe("a w2 · node 2 of 6"));
    await waitFor(() => expect(posts("/selection")).toHaveLength(1));
    await settle();
    fireEvent.click(document.querySelector("[data-select-node='a.w1']") as HTMLButtonElement);
    await waitFor(() => expect(resultValue("selected")).toBe("a w1 · node 1 of 6"));
    await settle();
    expect(posts("/selection")).toHaveLength(1);
    expect(document.querySelector("[data-selection-note]")).toBeNull();
  });
});

// S11-F2 (A 3.9): `counts` is optional in the experiment read; an unpublished count is never printed as 0.
describe("S11-F2 · 04 batch with no published counts", () => {
  it("recover: the message, Review remaining work and the Activity row say `count not published`, never `the 0 runs`", async () => {
    const rec = s6Detail("batch-recover");
    const { counts: _counts, ...noCounts } = rec;
    const state = makeServer(noCounts as AiNativeExperimentDetail, s6PlanOf(rec));
    serve(state);
    // Neither the experiment read nor the session axis publishes counts (the fixture axis would fill zeros).
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const answer = await inner(url, init);
      if (!url.includes("/snapshot")) return answer;
      const body = (await answer.json()) as SessionSnapshot;
      const { experiment: _experiment, ...axes } = body.axes as SessionSnapshot["axes"] & { experiment?: unknown };
      return json(200, { ...body, axes });
    }));
    renderAt(VERIFY);
    await waitFor(() => expect(cta().textContent).toBe("Review remaining work"), READ_WAIT);
    expect(cta().title).toBe(reviewRemainingTitle(null));
    expect(cta().title).toContain("count not published");
    await waitFor(() => expect(document.querySelector("[data-entry='experiment'] .txt")?.textContent).toContain("the runs not started (count not published) need a new approval; the reused runs (count not published) are never rerun."));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.querySelector("[data-activity-list]")?.textContent).toContain("not started · count not published · approval expired");
    expect(document.body.textContent).not.toMatch(/the 0 runs|\b0 not started|the 0 reused/);
  });
});
// end S11-F2
