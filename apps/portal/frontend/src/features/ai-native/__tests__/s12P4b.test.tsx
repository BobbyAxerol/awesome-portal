/**
 * S12-P4B · frontend consumers of the S12-P2A / P2B contracts.
 *
 * UI_FIXTURE lane (fetch stubs, jsdom): every test drives a click or a key, checks the request that went
 * out, and checks that the page shows only what the server answered. Nothing here is a real-lane receipt.
 *
 * Rows: QF-SH-06 Pause, QF-SH-07 Steer, QF-SH-08 Resume (tasks.control), QF-SH-13 question-card cancel,
 * QF-00-07 Loop Map counts (loop/summary), QF-04-14 runner three-axis status + driver, QF-BE-12 user
 * preferences (Settings, CAS, applied layout / chart view, model-profile pre-fill).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { useState } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { aiNativeApi, NOT_MODIFIED, UnexpectedDocumentError, expectSchema } from "../api/aiNativeClient";
import type {
  ActionAffordance,
  AiNativeBatchContinuation,
  AiNativeBatchRunnerStatus,
  AiNativeExperimentDetail,
  AiNativeLoopSummary,
  AiNativeUserPreferences,
  AiNativeUserPreferenceValues,
  Interaction,
  SessionSnapshot,
} from "../api/types";
import { aiNativeKeys, USER_SCOPE } from "../api/queryKeys";
import { buildScene } from "../chart/scene";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import { AI_NATIVE_ROOT, readResultsPath, sessionPath, verifyPath } from "../routes";
import { STEER_FORM_LABEL, STEER_SEND } from "../screens/TaskControls";
import { loopCount, loopSummaryEmpty } from "../state/loopSummary";
import { EMPTY_PREFERENCE_VALUES, PreferencesProvider, rangeStartIndex, RANGE_MS } from "../state/preferences";
import { CANCELLED_LABEL, controlAnswerLine, STEER_NOTE_MAX, steerNoteIssue, taskControlPrecondition } from "../state/taskControls";
import { VERIFY_TIMING } from "../state/verify";
import { CONTINUATION_TIMING } from "../state/verifyContinuation";
import { pageDriver, RUNNER_BACKEND_COPY, RUNNER_FALLBACK_COPY } from "../state/verifyRunner";
import {
  affordance,
  AGENT_TRN,
  ANCHOR,
  ATT,
  barsPage,
  DIGEST,
  ev,
  FIXTURE_SNAPSHOT,
  fixtureBarsList,
  HOUR,
  json,
  listPage,
  r3Sources,
  s6DispatchResult,
  s6ReadyPlan,
  s6Snapshot,
  s6WaitingOnReady,
  session,
  SID,
  snapshot,
  TID,
} from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_p4b" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const NOT_READABLE = { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" };

type Body = Record<string, unknown> | undefined;
type Call = { url: string; method: string; body: Body; headers: Record<string, string> };
let calls: Call[] = [];
type Handler = (url: string, method: string, body: Body) => Response | Promise<Response> | undefined;

/* ------------------------------------------------------------- fixtures */

function preferences(patch: Partial<AiNativeUserPreferences> = {}, values: Partial<AiNativeUserPreferenceValues> = {}): AiNativeUserPreferences {
  return {
    schema_version: "ai_native.user_preferences.v1",
    user_id: "usr_p4b",
    seq: 0,
    values: { ...EMPTY_PREFERENCE_VALUES, ...values },
    model_profile: { ref: null, state: "NOT_SET", reason: null },
    budget_limits: { analysis_cpu_ms: 30000, analysis_wall_ms: 60000, analysis_max_bars: 8192, batch_max_nodes: 9 },
    budget_effective: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null },
    budget_clamped: [],
    grants: "NONE",
    updated_at_utc_ms: null,
    etag: "\"prefs-0\"",
    as_of_utc_ms: 1760000000000,
    ...patch,
  };
}

function loopSummary(patch: Partial<AiNativeLoopSummary> = {}): AiNativeLoopSummary {
  return {
    schema_version: "ai_native.loop_summary.v1",
    workspace_id: "ws1",
    scope: "ACTOR",
    sessions: { total: 7, active: 3 },
    jobs: { analyses: 2, previews: null, experiment_nodes: 1, experiment_nodes_unobserved: 1 },
    approvals: { analysis_approvals: 1, plans_ready: 0 },
    attention: { failed: 1, expired: 0, needs_action: 2 },
    absent: [{ part: "jobs.previews", reason_code: "FLAG_OFF" }],
    as_of_utc_ms: 1760000900000,
    ...patch,
  };
}

const INTERACTION: Interaction = {
  schema_version: "ai_native.user_interaction.v1",
  interaction_id: "int_aaaaaaaaaaaaaaaaaaaa",
  task_id: TID,
  turn_id: AGENT_TRN,
  revision: 2,
  context_revision: 1,
  kind: "clarification",
  status: "AWAITING_USER",
  title: "Which window first?",
  questions: [{ id: "window", type: "single_choice", options: [{ id: "short", label: "Short" }, { id: "long", label: "Long" }], allow_free_text: false, required: false }],
  effect: "CONTEXT_ONLY",
  answers: null,
  answered_at_utc_ms: null,
  created_at_utc_ms: 1760000004000,
} as Interaction;

const control = (patch: Partial<ActionAffordance> = {}) => affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "TASK_CONTROL", required_inputs: ["control"], ...patch });

/** A snapshot with a selected task in `task` state and the tasks.control row (enabled unless patched). */
function taskSnapshot(task: SessionSnapshot["axes"]["task"], row: Partial<ActionAffordance> | null = {}, patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  const base = snapshot();
  return snapshot({
    selected: { ...base.selected, task_id: TID },
    axes: { ...base.axes, task },
    available_actions: [affordance(), ...(row === null ? [] : [control(row)])],
    ...patch,
  });
}

function taskOf(state: string) {
  return { task_id: TID, session_id: SID, kind: "CHAT", state, state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 2, stopped_at_utc_ms: null };
}
const controlAnswer = (state: string, applied: boolean, reason: string | null = null) => ({ schema_version: "ai_native.task_control.v1", task: taskOf(state), applied, reason_code: reason, replayed: false });

/* ------------------------------------------------------------- harness */

function serve(handler: Handler = () => undefined, snap: SessionSnapshot | (() => SessionSnapshot) = snapshot(), activity: unknown[] = []) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body, headers: { ...((init?.headers as Record<string, string>) ?? {}) } });
      const answer = await handler(url, method, body);
      if (answer) return answer;
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: activity, next_after_seq: null, has_more: false, event_cursor: activity.length, as_of_utc_ms: 1 });
      if (url.includes("/snapshot")) return json(200, typeof snap === "function" ? snap() : snap);
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session()]));
      return json(404, NOT_READABLE);
    }),
  );
}
const of = (fragment: string, method = "POST") => calls.filter((call) => call.method === method && call.url.includes(fragment));

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
const where = () => screen.getByTestId("where").textContent;

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openActivity(snap: SessionSnapshot | (() => SessionSnapshot), handler?: Handler) {
  serve(handler, snap);
  renderAt(sessionPath(SID));
  await screen.findByText(/snapshot 4/);
  fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
  return screen.getByRole("group", { name: "Agent controls" });
}

function deferred<T>() {
  let resolveIt: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolveIt = done;
  });
  return { promise, resolve: resolveIt };
}

async function settle(ms = 120) {
  await act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ============================================================ pure parts */

describe("S12-P4B · pure rules", () => {
  it("task-control preconditions follow the server's accepted states; the answer line keeps the reason code verbatim", () => {
    expect(taskControlPrecondition("PAUSE", "RUNNING")).toBeNull();
    expect(taskControlPrecondition("PAUSE", "PAUSED")).toBe("task PAUSED · Pause applies to a RUNNING task");
    expect(taskControlPrecondition("RESUME", "PAUSED")).toBeNull();
    expect(taskControlPrecondition("STEER", "WAITING_INPUT")).toBeNull();
    expect(taskControlPrecondition("STEER", "STOPPED")).toContain("Steer applies to a RUNNING, PAUSED or WAITING_INPUT task");
    expect(taskControlPrecondition("PAUSE", null)).toBe("no task in this session yet");
    expect(controlAnswerLine("PAUSE", { applied: false, reason_code: "TASK_NOT_RUNNING", task: { state: "WAITING_INPUT" } })).toBe("PAUSE not applied · TASK_NOT_RUNNING · the task is not running · nothing changed");
    expect(controlAnswerLine("RESUME", { applied: false, reason_code: "SOME_NEW_CODE", task: { state: "RUNNING" } })).toBe("RESUME not applied · SOME_NEW_CODE");
    expect(controlAnswerLine("PAUSE", { applied: true, reason_code: null, task: { state: "PAUSED" } })).toBe("PAUSE applied · task PAUSED");
    expect(steerNoteIssue("   ")).toBe("write a note first");
    expect(steerNoteIssue("x".repeat(STEER_NOTE_MAX + 1))).toBe(`at most ${STEER_NOTE_MAX} characters`);
    expect(steerNoteIssue(" check 2023 first ")).toBeNull();
  });

  it("Loop counts: a null part is its typed reason (never 0); the empty state needs published zeros", () => {
    const summary = loopSummary();
    expect(loopCount(summary.jobs.previews, "jobs.previews", summary)).toEqual({ kind: "absent", reason: "not counted · FLAG_OFF" });
    expect(loopCount(null, "approvals.plans_ready", summary)).toEqual({ kind: "absent", reason: "not published" });
    expect(loopCount(0, "approvals.plans_ready", summary)).toEqual({ kind: "count", value: 0 });
    expect(loopSummaryEmpty(summary)).toBe(false);
    expect(loopSummaryEmpty(loopSummary({ sessions: { total: 4, active: 0 }, jobs: { analyses: 0, previews: null, experiment_nodes: 0, experiment_nodes_unobserved: 0 }, approvals: { analysis_approvals: 0, plans_ready: 0 }, attention: { failed: 0, expired: 0, needs_action: 0 } }))).toBe(true);
  });

  it("runner driver: BACKEND_RUNNER keeps the page off, PAGE_FALLBACK (or a refused read) keeps the page path, an unanswered read waits", () => {
    const status = (driver: AiNativeBatchRunnerStatus["driver"]) => ({ driver }) as AiNativeBatchRunnerStatus;
    expect(pageDriver(status("BACKEND_RUNNER"), "answered")).toBe("RUNNER");
    expect(pageDriver(status("PAGE_FALLBACK"), "answered")).toBe("PAGE");
    expect(pageDriver(status("NONE"), "answered")).toBe("NONE");
    expect(pageDriver(null, "loading")).toBe("WAIT");
    expect(pageDriver(null, "refused")).toBe("PAGE");
  });

  it("chart range preference: the first bar inside the range; ALL / not set / a range covering everything = all bars", () => {
    const anchors = Array.from({ length: 72 }, (_, index) => ANCHOR + index * HOUR);
    expect(rangeStartIndex(anchors, "1D")).toBe(48);
    expect(rangeStartIndex(anchors, "1W")).toBeNull();
    expect(rangeStartIndex(anchors, "ALL")).toBeNull();
    expect(rangeStartIndex(anchors, null)).toBeNull();
    expect(RANGE_MS["1M"]).toBe(30 * 86_400_000);
  });

  it("preferences are cached under the actor (a logout drops every [\"ai-native\", actor] query), never under a workspace", () => {
    expect(aiNativeKeys.preferences("usr_p4b").slice(0, 2)).toEqual(["ai-native", "usr_p4b"]);
    expect(aiNativeKeys.preferences("usr_p4b")).toEqual(["ai-native", "usr_p4b", USER_SCOPE, "preferences"]);
  });

  it("a new read with another document is refused as unreadable, never drawn; a 304 passes through", async () => {
    await expect(expectSchema(Promise.resolve({ body: { schema_version: "x" }, etag: null }), "ai_native.loop_summary.v1")).rejects.toBeInstanceOf(UnexpectedDocumentError);
    await expect(expectSchema(Promise.resolve(NOT_MODIFIED), "ai_native.loop_summary.v1")).resolves.toBe(NOT_MODIFIED);
  });

  it("guard: no ai-native source keeps a NOT_BUILT disabled reason or the TASK_CONTROL_PENDING constant", () => {
    const root = resolve(__dirname, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry !== "__tests__") walk(full);
        } else if (/\.tsx?$/.test(entry)) files.push(full);
      }
    };
    walk(root);
    const offenders = files.filter((file) => {
      const text = readFileSync(file, "utf8");
      return /TASK_CONTROL_PENDING/.test(text) || (/, "NOT_BUILT"\)/.test(text) && !file.endsWith("disabledReason.ts"));
    });
    expect(offenders).toEqual([]);
  });
});

/* ============================================== QF-SH-06 / 07 / 08 controls */

describe("S12-P4B · task controls PAUSE / RESUME / STEER (QF-SH-06…08)", () => {
  it("QF-SH-06 Pause sends one tasks.control PAUSE with a key; nothing changes before the server answers; the line shows the server's state", async () => {
    const answer = deferred<Response>();
    let paused = false;
    const group = await openActivity(
      () => (paused ? taskSnapshot("PAUSED") : taskSnapshot("RUNNING")),
      (url, method) => (method === "POST" && url.endsWith(`/tasks/${TID}/control`) ? answer.promise : undefined),
    );
    const pause = within(group).getByRole("button", { name: "Pause" }) as HTMLButtonElement;
    expect(pause.disabled).toBe(false);
    expect(pause.getAttribute("data-action-id")).toBe("tasks.control");
    fireEvent.click(pause);
    fireEvent.click(pause);
    await waitFor(() => expect(of("/control")).toHaveLength(1));
    expect(of("/control")[0].body).toMatchObject({ control: "PAUSE" });
    expect(typeof of("/control")[0].body?.idempotency_key).toBe("string");
    expect(of("/control")[0].body).not.toHaveProperty("note");
    /* In flight: the controls are busy, nothing says PAUSED, Resume is still not offered. */
    expect(pause.getAttribute("aria-busy")).toBe("true");
    expect(document.body.textContent).not.toContain("PAUSE applied");
    expect((within(group).getByRole("button", { name: "Resume" }) as HTMLButtonElement).disabled).toBe(true);
    paused = true;
    answer.resolve(json(200, controlAnswer("PAUSED", true)));
    expect(await screen.findByText("PAUSE applied · task PAUSED")).toBeTruthy();
    /* The snapshot read after the answer decides the controls: Resume now, Pause not. */
    await waitFor(() => expect((within(group).getByRole("button", { name: "Resume" }) as HTMLButtonElement).disabled).toBe(false));
    expect(pause.disabled).toBe(true);
  });

  it("QF-SH-06 a refused PAUSE (applied:false) shows the reason code verbatim with words; the task stays as the server says", async () => {
    const group = await openActivity(taskSnapshot("RUNNING"), (url, method) => (method === "POST" && url.endsWith("/control") ? json(200, controlAnswer("WAITING_INPUT", false, "TASK_NOT_RUNNING")) : undefined));
    fireEvent.click(within(group).getByRole("button", { name: "Pause" }));
    const line = await screen.findByText("PAUSE not applied · TASK_NOT_RUNNING · the task is not running · nothing changed");
    expect(line.getAttribute("role")).toBe("status");
    expect(document.body.textContent).not.toContain("PAUSE applied");
  });

  it("QF-SH-08 Resume is offered only for a PAUSED task and sends RESUME; TASK_NOT_PAUSED is shown verbatim", async () => {
    const group = await openActivity(taskSnapshot("PAUSED"), (url, method) => (method === "POST" && url.endsWith("/control") ? json(200, controlAnswer("RUNNING", false, "TASK_NOT_PAUSED")) : undefined));
    const pause = within(group).getByRole("button", { name: "Pause" }) as HTMLButtonElement;
    expect(pause.disabled).toBe(true);
    expect(document.getElementById(pause.getAttribute("aria-describedby") as string)?.textContent).toContain("Pause · task PAUSED · Pause applies to a RUNNING task");
    expect(pause.getAttribute("data-reason-kind")).toBe("PRECONDITION");
    fireEvent.click(within(group).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(of("/control")).toHaveLength(1));
    expect(of("/control")[0].body).toMatchObject({ control: "RESUME" });
    expect(await screen.findByText("RESUME not applied · TASK_NOT_PAUSED · the task is not paused · nothing to resume")).toBeTruthy();
  });

  it("QF-SH-07 Steer opens a note form with the server's limit; Send needs a note; Ctrl+Enter sends the trimmed note; only an applied answer clears it", async () => {
    let answerWith: "refuse" | "apply" = "refuse";
    const group = await openActivity(taskSnapshot("WAITING_INPUT"), (url, method) =>
      method === "POST" && url.endsWith("/control")
        ? json(200, answerWith === "apply" ? controlAnswer("WAITING_INPUT", true) : controlAnswer("WAITING_INPUT", false, "TASK_NOT_STEERABLE"))
        : undefined,
    );
    fireEvent.click(within(group).getByRole("button", { name: "Steer" }));
    const form = screen.getByRole("form", { name: STEER_FORM_LABEL });
    const note = within(form).getByRole("textbox", { name: STEER_FORM_LABEL }) as HTMLTextAreaElement;
    expect(note.maxLength).toBe(STEER_NOTE_MAX);
    const send = within(form).getByRole("button", { name: STEER_SEND }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(document.getElementById(send.getAttribute("aria-describedby") as string)?.textContent).toBe(`${STEER_SEND} · write a note first`);
    fireEvent.change(note, { target: { value: "  check the 2023 window before 2024  " } });
    expect(send.disabled).toBe(false);
    fireEvent.keyDown(note, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(of("/control")).toHaveLength(1));
    expect(of("/control")[0].body).toMatchObject({ control: "STEER", note: "check the 2023 window before 2024" });
    expect(await screen.findByText("STEER not applied · TASK_NOT_STEERABLE · this task cannot take a note now · nothing was stored")).toBeTruthy();
    /* Refused: the reader's note is kept. */
    expect((screen.getByRole("textbox", { name: STEER_FORM_LABEL }) as HTMLTextAreaElement).value).toBe("  check the 2023 window before 2024  ");
    answerWith = "apply";
    fireEvent.click(screen.getByRole("button", { name: STEER_SEND }));
    await waitFor(() => expect(of("/control")).toHaveLength(2));
    expect(await screen.findByText("STEER applied · note stored · delivered once with the next model attempt · task WAITING_INPUT")).toBeTruthy();
    expect(screen.queryByRole("form", { name: STEER_FORM_LABEL })).toBeNull();
  });

  it("with no tasks.control row (or a disabled one) Pause / Steer / Resume stay disabled with the server's typed reason and send nothing", async () => {
    const group = await openActivity(taskSnapshot("RUNNING", { enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION" }));
    for (const name of ["Pause", "Steer", "Resume"]) {
      const button = within(group).getByRole("button", { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("data-reason-kind")).toBe("NOT_PERMITTED");
    }
    await settle();
    expect(of("/control")).toHaveLength(0);
  });
});

/* ======================================================= QF-SH-13 cancel */

describe("S12-P4B · cancel an open question card (QF-SH-13)", () => {
  const withCard = (row: Partial<ActionAffordance> = {}) =>
    taskSnapshot("WAITING_INPUT", {}, {
      event_cursor: 3,
      available_actions: [affordance(), control(), affordance({ action_id: "interactions.reply", target_ref: INTERACTION.interaction_id, effect_class: "CONTEXT_ONLY", required_inputs: ["answers"], ...row })],
    });
  const activity = [{ ...ev("interaction.requested", { interaction: INTERACTION }, 3), turn_id: AGENT_TRN, attempt_id: ATT }];

  async function openCard(handler: Handler, snap = withCard()) {
    serve(handler, snap, activity);
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    return (await waitFor(() => {
      const card = document.querySelector(`[data-interaction="${INTERACTION.interaction_id}"]`);
      if (!card) throw new Error("card not drawn");
      return card;
    })) as HTMLElement;
  }

  // S12-P7 (DX-332): a question asked on 05 (a CHAT task) is answered on 05; before, 05 drew no card and the turn waited with Stop only.
  it("05 Read Results draws the open question card with its answer and cancel controls", async () => {
    serve(() => undefined, withCard(), activity);
    renderAt(readResultsPath(SID));
    const card = (await waitFor(() => {
      const found = document.querySelector(`[data-entry="interaction"] [data-interaction="${INTERACTION.interaction_id}"]`);
      if (!found) throw new Error("card not drawn on 05");
      return found;
    })) as HTMLElement;
    expect(within(card).getByText("Which window first?")).toBeTruthy();
    expect(within(card).getByRole("radio", { name: "Short" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Cancel question" })).toBeTruthy();
  });

  it("asks once more, then posts one cancel with the revision read and a key; the card shows CANCELLED only from the server's row; no answer is sent", async () => {
    const answer = deferred<Response>();
    const card = await openCard((url, method) => (method === "POST" && url.endsWith(`/interactions/${INTERACTION.interaction_id}/cancel`) ? answer.promise : undefined));
    fireEvent.click(within(card).getByRole("button", { name: "Cancel question" }));
    const confirm = within(card).getByRole("group", { name: "Cancel question" });
    expect(confirm.textContent).toContain("The agent task stops");
    expect(of("/cancel")).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel question" }));
    await waitFor(() => expect(of("/cancel")).toHaveLength(1));
    expect(of("/cancel")[0].body).toEqual({ revision: 2, idempotency_key: expect.any(String) });
    /* In flight: still AWAITING_USER, nothing says cancelled. */
    expect(card.textContent).toContain("AWAITING_USER");
    expect(card.textContent).not.toContain(CANCELLED_LABEL);
    answer.resolve(
      json(200, {
        schema_version: "ai_native.interaction_cancel.v1",
        interaction: { ...INTERACTION, revision: 3, status: "CANCELLED", answered_at_utc_ms: 1760000005000, cancellation: { cancelled_at_utc_ms: 1760000005000 } },
        task: { ...taskOf("STOPPED"), state_reason: "INTERACTION_CANCELLED" },
        replayed: false,
      }),
    );
    await waitFor(() => expect(card.querySelector("[data-closed-reason]")?.textContent).toBe(`${CANCELLED_LABEL} · 2025-10-09 08:53Z`));
    expect(card.textContent).toContain("CANCELLED");
    expect(of("/reply")).toHaveLength(0);
    expect(card.textContent).not.toContain("recorded · revision");
  });

  it("a cancel past the TTL (409 EXPIRED) is a typed reason on the card and the session is read again; a transport failure retries with the same key", async () => {
    let attempt = 0;
    const card = await openCard((url, method) => {
      if (method !== "POST" || !url.endsWith("/cancel")) return undefined;
      attempt += 1;
      if (attempt === 1) throw new TypeError("network down");
      return json(409, { error: { code: "AI_NATIVE_INTERACTION_EXPIRED", message: "expired" }, request_id: "r" });
    });
    const go = async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Cancel question" }));
      fireEvent.click(within(within(card).getByRole("group", { name: "Cancel question" })).getByRole("button", { name: "Cancel question" }));
    };
    await go();
    await waitFor(() => expect(card.querySelector("[data-cancel-refusal]")).not.toBeNull());
    const snapshotsBefore = of("/snapshot", "GET").length;
    await go();
    await waitFor(() => expect(of("/cancel")).toHaveLength(2));
    expect(of("/cancel")[1].body?.idempotency_key).toBe(of("/cancel")[0].body?.idempotency_key);
    await waitFor(() => expect(card.querySelector("[data-cancel-refusal]")?.textContent ?? "").toContain("Cancel question · not applied · AI_NATIVE_INTERACTION_EXPIRED · AI_NATIVE_INTERACTION_EXPIRED · this question expired without an answer"));
    await waitFor(() => expect(of("/snapshot", "GET").length).toBeGreaterThan(snapshotsBefore));
    expect(card.textContent).toContain("AWAITING_USER");
  });

  it("a disabled reply row keeps Cancel question disabled with its reason; nothing is posted", async () => {
    const card = await openCard(() => undefined, withCard({ enabled: false, reason_code: "AI_NATIVE_REASON_INTERACTION_STALE" }));
    const cancel = within(card).getByRole("button", { name: "Cancel question" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    expect(document.getElementById(cancel.getAttribute("aria-describedby") as string)?.textContent).toMatch(/^Cancel question · /);
    await settle();
    expect(of("/cancel")).toHaveLength(0);
  });
});

/* ======================================================== QF-00-07 counts */

describe("S12-P4B · Loop Map counts from loop/summary (QF-00-07)", () => {
  const card = () => document.querySelector("[data-loop-summary]") as HTMLElement;

  it("shows the reader's own counts; a flag-off part is its reason, never 0; loading is its own state first", async () => {
    const answer = deferred<Response>();
    serve((url) => (url.startsWith(`${API}/loop/summary`) ? answer.promise : undefined));
    renderAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(card()?.getAttribute("data-loop-state")).toBe("loading"));
    answer.resolve(json(200, loopSummary(), { ETag: "\"loop-1\"" }));
    await waitFor(() => expect(card().getAttribute("data-loop-state")).toBe("available"));
    const cell = (label: string) => card().querySelector(`[data-loop-count="${label}"]`) as HTMLElement;
    expect(cell("sessions").textContent).toBe("sessions7");
    expect(cell("analyses running").textContent).toBe("analyses running2");
    expect(cell("previews running").textContent).toBe("previews runningnot counted · FLAG_OFF");
    expect(cell("previews running").getAttribute("data-count-kind")).toBe("absent");
    expect(cell("plans ready to approve").textContent).toBe("plans ready to approve0");
    expect(card().textContent).toContain("scope ACTOR · your own sessions, jobs and cards only · never a workspace total");
    expect(of("/loop/summary", "GET")).toHaveLength(1);
    expect(of("/loop/summary", "POST")).toHaveLength(0);
  });

  it("empty ≠ unavailable ≠ denied: published zeros are empty, a 503 is unavailable, a 404 is denied (never a 0)", async () => {
    serve((url) => (url.startsWith(`${API}/loop/summary`) ? json(200, loopSummary({ sessions: { total: 2, active: 0 }, jobs: { analyses: 0, previews: 0, experiment_nodes: 0, experiment_nodes_unobserved: 0 }, approvals: { analysis_approvals: 0, plans_ready: 0 }, attention: { failed: 0, expired: 0, needs_action: 0 }, absent: [] })) : undefined));
    const first = renderAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(card()?.getAttribute("data-loop-state")).toBe("empty"));
    expect(card().textContent).toContain("empty · nothing waiting");
    first.unmount();
    serve((url) => (url.startsWith(`${API}/loop/summary`) ? json(503, { error: { code: "AI_NATIVE_SESSION_UNAVAILABLE", message: "x" }, request_id: "r" }) : undefined));
    const second = renderAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(card()?.getAttribute("data-loop-state")).toBe("unavailable"));
    expect(card().querySelector("[data-loop-count]")).toBeNull();
    second.unmount();
    serve((url) => (url.startsWith(`${API}/loop/summary`) ? json(404, NOT_READABLE) : undefined));
    renderAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(card()?.getAttribute("data-loop-state")).toBe("denied"));
    expect(card().querySelector("[data-loop-count]")).toBeNull();
  });

  it("the read is revalidatable: a held copy goes out with If-None-Match and a 304 keeps it", async () => {
    serve((url, _method) => (url.startsWith(`${API}/loop/summary`) ? json(304, null) : undefined));
    await aiNativeApi.loopSummary({ etag: "\"loop-1\"" });
    expect(of("/loop/summary", "GET")[0].headers["If-None-Match"]).toBe("\"loop-1\"");
  });
});

/* ===================================================== QF-04-14 runner */

describe("S12-P4B · 04 continuation runner status (QF-04-14)", () => {
  const CID = "bcn_screencontinueaaaaa";
  const continuationOf = (detail: AiNativeExperimentDetail, nodeId: string): AiNativeBatchContinuation => ({
    continuation_id: CID, experiment_id: detail.experiment.experiment_id, approval_id: detail.approvals[0]?.approval_id ?? null,
    plan_revision_id: detail.experiment.head_plan_revision_id, seq: 1, state: "ACTIVE", reason_code: null, next_node_id: nodeId, started_at_utc_ms: 1, stopped_at_utc_ms: null,
  });
  const runner = (detail: AiNativeExperimentDetail, patch: Partial<AiNativeBatchRunnerStatus>): AiNativeBatchRunnerStatus => ({
    schema_version: "ai_native.batch_runner_status.v1",
    experiment_id: detail.experiment.experiment_id,
    continuation: detail.continuation ?? null,
    consent_state: "ACTIVE",
    consent_reason_code: null,
    execution_state: "STEPPING",
    execution_reason_code: null,
    runner_presence: { state: "PRESENT", heartbeat_at_utc_ms: 1760000000000, reason_code: null },
    driver: "BACKEND_RUNNER",
    last_step: { at_utc_ms: 1760000000000, outcome: "STEPPED", reason_code: null, node_id: null },
    as_of_utc_ms: 1760000000000,
    ...patch,
  });

  function batchServe(status: (detail: AiNativeExperimentDetail) => AiNativeBatchRunnerStatus | Response) {
    const waiting = s6WaitingOnReady();
    const plan = s6ReadyPlan();
    const aw1 = (waiting.detail.head_nodes ?? []).find((node) => node.node_key === "a.w1")!;
    const detail: AiNativeExperimentDetail = { ...waiting.detail, continuation: continuationOf(waiting.detail, aw1.node_id) };
    const xpt = detail.experiment.experiment_id;
    serve((url, method) => {
      if (url.includes("/snapshot")) {
        const snap = s6Snapshot(detail, plan);
        return json(200, { ...snap, available_actions: [...snap.available_actions, affordance({ action_id: "experiments.stop_continuation", target_ref: plan.plan_revision_id, effect_class: "TASK_CONTROL" })] });
      }
      if (url === `${API}/experiments/${xpt}/continuation/runner`) {
        const answer = status(detail);
        return answer instanceof Response ? answer : json(200, answer, { ETag: "\"runner-1\"" });
      }
      if (method === "POST" && url.endsWith(`/experiments/${xpt}/dispatch`)) return json(202, { ...s6DispatchResult(waiting.detail.approvals[0], { ...(aw1.command as NonNullable<typeof aw1.command>), state: "ADMITTED" }, plan), continuation: detail.continuation });
      if (url.startsWith(`${API}/experiments?`)) return json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [detail.experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      if (url === `${API}/experiments/${xpt}`) return json(200, detail);
      if (url.startsWith(`${API}/plans/`)) return json(200, plan);
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], []));
      return undefined;
    });
    renderAt(verifyPath(SID));
    return { detail, aw1, xpt };
  }

  beforeEach(() => {
    VERIFY_TIMING.pollFirstMs = 30;
    VERIFY_TIMING.pollMaxMs = 60;
    CONTINUATION_TIMING.stepMs = [0, 20, 20, 20, 20];
  });
  afterEach(() => {
    VERIFY_TIMING.pollFirstMs = 2000;
    VERIFY_TIMING.pollMaxMs = 10000;
    CONTINUATION_TIMING.stepMs = [0, 5_000, 10_000, 20_000, 30_000];
  });

  it("BACKEND_RUNNER: the three axes and the driver are drawn apart and the page never sends a step itself", async () => {
    batchServe((detail) => runner(detail, {}));
    const status = await waitFor(() => {
      const element = document.querySelector("[data-runner-status]");
      if (!element || element.getAttribute("data-runner-driver") !== "BACKEND_RUNNER") throw new Error("runner status not read");
      return element as HTMLElement;
    }, { timeout: 6000 });
    const axis = (name: string) => status.querySelector(`[data-runner-axis="${name}"]`)?.textContent;
    expect(axis("consent")).toBe("consent ACTIVE");
    expect(axis("execution")).toBe("execution STEPPING");
    expect(axis("runner")).toBe("runner PRESENT");
    expect(axis("driver")).toBe("driver BACKEND_RUNNER");
    expect(status.querySelector("[data-runner-copy]")?.textContent).toBe(RUNNER_BACKEND_COPY);
    expect(status.querySelector("[data-runner-last-step]")?.textContent).toMatch(/^last runner step STEPPED · 2025-10-09 08:53 UTC$/);
    await settle(200);
    expect(of("/dispatch")).toHaveLength(0);
  });

  it("PAGE_FALLBACK (runner NOT_DEPLOYED): the page path steps with the shared key and says it is not durable", async () => {
    const { aw1 } = batchServe((detail) => runner(detail, { runner_presence: { state: "NOT_DEPLOYED", heartbeat_at_utc_ms: null, reason_code: "RUNNER_FLAGS_OFF" }, driver: "PAGE_FALLBACK", execution_state: "IDLE", last_step: null }));
    await waitFor(() => expect(of("/dispatch").length).toBeGreaterThanOrEqual(1), { timeout: 6000 });
    expect(of("/dispatch")[0].body).toMatchObject({ continuation_id: CID, idempotency_key: `continue:${CID}:${aw1.node_id}` });
    const status = document.querySelector("[data-runner-status]") as HTMLElement;
    expect(status.querySelector('[data-runner-axis="runner"]')?.textContent).toBe("runner NOT_DEPLOYED · RUNNER_FLAGS_OFF");
    expect(status.querySelector("[data-runner-copy]")?.textContent).toBe(RUNNER_FALLBACK_COPY);
  });

  it("a refused runner read is a typed reason and the S11-B5 page fallback stays", async () => {
    batchServe(() => json(404, { error: { code: "AI_NATIVE_BATCH_NOT_ENABLED", message: "x" }, request_id: "r" }));
    await waitFor(() => {
      const text = document.querySelector("[data-runner-refusal]")?.textContent ?? "";
      expect(text).toContain("runner status · AI_NATIVE_BATCH_NOT_ENABLED");
      expect(text).toContain(RUNNER_FALLBACK_COPY);
    }, { timeout: 6000 });
    await waitFor(() => expect(of("/dispatch").length).toBeGreaterThanOrEqual(1), { timeout: 6000 });
  });
});

/* ===================================================== QF-BE-12 prefs */

describe("S12-P4B · user preferences (QF-BE-12)", () => {
  function prefServer(state: { prefs: AiNativeUserPreferences; save?: (body: Body) => Response }, snap: SessionSnapshot = snapshot()) {
    serve((url, method, body) => {
      if (url === `${API}/preferences` && method === "GET") return json(200, state.prefs, { ETag: state.prefs.etag });
      if (url === `${API}/preferences/revisions` && method === "POST") return state.save ? state.save(body) : json(409, NOT_READABLE);
      return undefined;
    }, snap);
  }

  async function openSettings() {
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    await waitFor(() => expect(within(dialog).queryByRole("form", { name: "Preferences" })).not.toBeNull());
    return dialog;
  }

  it("Settings opens from the shell; every field reads not set; Save sends the whole set against seq 0 with a key; the dialog shows the stored revision", async () => {
    const state = {
      prefs: preferences(),
      save: (body: Body) => {
        const saved = preferences({ seq: 1, values: body?.values as AiNativeUserPreferenceValues, updated_at_utc_ms: 1760000100000, etag: "\"prefs-1\"" });
        return json(201, { schema_version: "ai_native.user_preferences_save.v1", preferences: saved, replayed: false });
      },
    };
    prefServer(state);
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    const dialog = await openSettings();
    expect(within(dialog).getByText(/revision 0 · never saved · every field not set/)).toBeTruthy();
    expect(within(dialog).getByText(/grants NONE/)).toBeTruthy();
    const scale = within(dialog).getByRole("combobox", { name: "price scale" }) as HTMLSelectElement;
    expect(scale.value).toBe("");
    expect(scale.selectedOptions[0].textContent).toBe("not set");
    fireEvent.change(scale, { target: { value: "LOG" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "default range" }), { target: { value: "1M" } });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: "batch_max_nodes" }), { target: { value: "4" } });
    expect(of("/preferences/revisions")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(of("/preferences/revisions")).toHaveLength(1));
    const sent = of("/preferences/revisions")[0].body as Record<string, unknown>;
    expect(sent.expected_seq).toBe(0);
    expect(typeof sent.idempotency_key).toBe("string");
    expect(sent.values).toEqual({
      ...EMPTY_PREFERENCE_VALUES,
      chart_view: { default_range: "1M", price_scale: "LOG", volume_pane: null },
      budget_defaults: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: 4 },
    });
    expect(await within(dialog).findByText("saved · revision 1")).toBeTruthy();
    expect(within(dialog).getByText(/^revision 1 · saved 2025-10-09/)).toBeTruthy();
  });

  it("a CAS conflict re-reads and shows the revision now current; the form shows it; nothing is written over it", async () => {
    const state: { prefs: AiNativeUserPreferences; save?: (body: Body) => Response } = { prefs: preferences({ seq: 1, etag: "\"prefs-1\"" }, { layout: { context_panel: null, details_drawer: null, landing: "LOOP_MAP" } }) };
    state.save = () => {
      state.prefs = preferences({ seq: 2, etag: "\"prefs-2\"" }, { layout: { context_panel: null, details_drawer: null, landing: "LAST_SESSION" } });
      return json(409, { error: { code: "AI_NATIVE_PREFERENCES_REVISION_CONFLICT", message: "moved" }, request_id: "r", details: { current_preferences_seq: 2 } });
    };
    prefServer(state);
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    const dialog = await openSettings();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "theme" }), { target: { value: "DARK" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    const line = await within(dialog).findByRole("alert");
    expect(line.textContent).toContain("AI_NATIVE_PREFERENCES_REVISION_CONFLICT");
    expect(line.textContent).toContain("revision now 2 · the form shows it · your unsaved choices were not applied");
    expect((within(dialog).getByRole("combobox", { name: "landing" }) as HTMLSelectElement).value).toBe("LAST_SESSION");
    expect((within(dialog).getByRole("combobox", { name: "theme" }) as HTMLSelectElement).value).toBe("");
    expect(of("/preferences/revisions")).toHaveLength(1);
    expect(of("/preferences", "GET").length).toBeGreaterThanOrEqual(2);
  });

  it("422 OUT_OF_LIMIT names the field and today's limit from the details; a clamped saved value says so", async () => {
    prefServer({
      prefs: preferences({ seq: 1, budget_effective: { analysis_cpu_ms: 20000, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null }, budget_clamped: ["analysis_cpu_ms"] }, { budget_defaults: { analysis_cpu_ms: 25000, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null } }),
      save: () => json(422, { error: { code: "AI_NATIVE_PREFERENCE_OUT_OF_LIMIT", message: "too big" }, request_id: "r", details: { field_path: "budget_defaults.analysis_cpu_ms", limit: 20000 } }),
    });
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    const dialog = await openSettings();
    expect((dialog.querySelector('[data-budget-field="analysis_cpu_ms"]') as HTMLElement).textContent).toContain("in use 20000 · clamped to today's limit");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    const line = await within(dialog).findByRole("alert");
    expect(line.textContent).toBe(`AI_NATIVE_PREFERENCE_OUT_OF_LIMIT · a budget default is above today's limit · nothing was saved · budget_defaults.analysis_cpu_ms · today's limit 20000`);
  });

  it("S12-P22B a value above the shown limit reaches the server: the input does not stop the submit, and the 422 line names the field and the limit", async () => {
    const posted: Body[] = [];
    prefServer({
      prefs: preferences({ seq: 1, budget_limits: { analysis_cpu_ms: 20000, analysis_wall_ms: 30000, analysis_max_bars: 8192, batch_max_nodes: 5 } }),
      save: (body) => {
        posted.push(body);
        return json(422, { error: { code: "AI_NATIVE_PREFERENCE_OUT_OF_LIMIT", message: "too big" }, request_id: "r", details: { field_path: "budget_defaults.batch_max_nodes", limit: 5 } });
      },
    });
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    const dialog = await openSettings();
    fireEvent.change(dialog.querySelector('[data-budget-field="batch_max_nodes"] input') as HTMLInputElement, { target: { value: "7" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    const line = await within(dialog).findByRole("alert");
    expect(posted).toHaveLength(1);
    expect((posted[0]?.values as { budget_defaults: { batch_max_nodes: number } }).budget_defaults.batch_max_nodes).toBe(7);
    expect(line.textContent).toBe(`AI_NATIVE_PREFERENCE_OUT_OF_LIMIT · a budget default is above today's limit · nothing was saved · budget_defaults.batch_max_nodes · today's limit 5`);
  });

  it("S12-P22B the 400 above the schema ceiling carries no field: the line names the code once, and the field and limit the form read", async () => {
    prefServer({
      prefs: preferences({ seq: 1, budget_limits: { analysis_cpu_ms: 20000, analysis_wall_ms: 30000, analysis_max_bars: 8192, batch_max_nodes: 9 } }),
      save: () => json(400, { error: { code: "AI_NATIVE_PREFERENCES_INVALID", message: "Invalid AI Native request." }, request_id: "r" }),
    });
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    const dialog = await openSettings();
    fireEvent.change(dialog.querySelector('[data-budget-field="batch_max_nodes"] input') as HTMLInputElement, { target: { value: "10" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    const line = await within(dialog).findByRole("alert");
    expect(line.textContent).toBe(`AI_NATIVE_PREFERENCES_INVALID · the preferences were refused as sent · nothing was saved · budget_defaults.batch_max_nodes · today's limit 9`);
    fireEvent.change(dialog.querySelector('[data-budget-field="batch_max_nodes"] input') as HTMLInputElement, { target: { value: "9" } });
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
  });

  it("S12-P22B a 400 with every value inside its limit names no field", async () => {
    prefServer({
      prefs: preferences({ seq: 1 }),
      save: () => json(400, { error: { code: "AI_NATIVE_PREFERENCES_INVALID", message: "Invalid AI Native request." }, request_id: "r" }),
    });
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    const dialog = await openSettings();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    const line = await within(dialog).findByRole("alert");
    expect(line.textContent).toBe("AI_NATIVE_PREFERENCES_INVALID · the preferences were refused as sent · nothing was saved");
  });

  it("a model profile never admitted says so: no switch was asked and nothing was admitted before", async () => {
    prefServer({
      prefs: preferences({ seq: 1 }),
      save: () => json(422, { error: { code: "PROVIDER_PROFILE_NOT_ADMITTED", message: "not admitted" }, request_id: "r" }),
    });
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    const dialog = await openSettings();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save preferences" }));
    const line = await within(dialog).findByRole("alert");
    expect(line.textContent).toBe("PROVIDER_PROFILE_NOT_ADMITTED · this model profile is not admitted for you in this workspace · nothing was saved");
  });

  it("a refused preferences read is a typed state in the dialog, never an empty form", async () => {
    serve((url) => (url === `${API}/preferences` ? json(503, { error: { code: "AI_NATIVE_SESSION_UNAVAILABLE", message: "x" }, request_id: "r" }) : undefined));
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    await waitFor(() => expect(dialog.textContent).toContain("The AI Native service did not answer"));
    expect(within(dialog).queryByRole("form", { name: "Preferences" })).toBeNull();
  });

  it("landing LAST_SESSION opens the newest session once when the module is entered at the Loop Map; an in-module return stays on the Loop Map", async () => {
    prefServer({ prefs: preferences({ seq: 1 }, { layout: { context_panel: null, details_drawer: null, landing: "LAST_SESSION" } }) });
    renderAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(where()).toBe(sessionPath(SID)));
    fireEvent.click(screen.getByRole("link", { name: "Loop Map" }));
    await waitFor(() => expect(where()).toBe(AI_NATIVE_ROOT));
    await settle();
    expect(where()).toBe(AI_NATIVE_ROOT);
  });

  it("context panel OPEN opens the agent column on Context at module entry", async () => {
    prefServer({ prefs: preferences({ seq: 1 }, { layout: { context_panel: "OPEN", details_drawer: null, landing: null } }) });
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Context" }).getAttribute("aria-selected")).toBe("true"));
  });

  it("chart view LOG + 1D sets the chart's initial scale and window once; a click on the view bar is the reader's own from then on", async () => {
    const day = fixtureBarsList();
    const bars = [0, 1, 2].flatMap((offset) => day.map((bar) => ({ ...bar, t_open_utc_ms: bar.t_open_utc_ms + offset * 24 * HOUR })));
    const page = barsPage({ bars, range: { start_inclusive_utc_ms: ANCHOR, end_exclusive_utc_ms: ANCHOR + 72 * HOUR }, gaps: [] });
    const scene = buildScene({ market: { page, snapshot: { ref: FIXTURE_SNAPSHOT, digest: DIGEST } } });
    serve((url) => (url === `${API}/preferences` ? json(200, preferences({ seq: 1 }, { chart_view: { default_range: "1D", price_scale: "LOG", volume_pane: "SHOWN" } })) : undefined));
    function Host() {
      const [current] = useState(scene);
      return <>{svgChartAdapter.render(current, { onCursor: () => undefined, onBrush: () => undefined, onLegendAction: () => undefined })}</>;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/research/quantbt/ai-native/s/x"]}>
          <PreferencesProvider actor="usr_p4b">
            <Host />
          </PreferencesProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(document.querySelector("[data-chart-preference]")?.textContent).toBe("from your preferences · range 1D · scale log"));
    const scale = screen.getByRole("group", { name: "Price scale" });
    expect(within(scale).getByRole("button", { name: "log" }).getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("[data-view-shown]")?.textContent).toMatch(/^bars \d+–63 of 63$/);
    fireEvent.click(within(scale).getByRole("button", { name: "price" }));
    expect(within(scale).getByRole("button", { name: "price" }).getAttribute("aria-pressed")).toBe("true");
    await settle();
    expect(within(scale).getByRole("button", { name: "price" }).getAttribute("aria-pressed")).toBe("true");
  });
});
