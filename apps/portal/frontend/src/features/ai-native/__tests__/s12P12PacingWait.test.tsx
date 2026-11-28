/**
 * S12-P12 (p12b, A2 §11.4 "2 jobs in parallel") · 04 Verify, single probe,
 * approved while another AI Native run of the same person is in flight.
 *
 * The server answers the approve with the command READY, `reason_code`
 * `PACING_RUN_ACTIVE`, no lease (DX-171) and a DEFER pacing receipt naming
 * the active run. Nothing sends that command by itself; route 9
 * (`commands.retry_dispatch`) asks again and re-checks pacing. Before this
 * pass 04 showed the plain intent copy (`approved`, run cell `UNBOUND ·
 * admission pending`, `Next: wait for admission → 05 Read`) and no control,
 * so the person could not see what waits, why, or how it moves on (P11
 * rehearsal). These tests hold the fix: the server's reason and what the
 * pacing receipt observed on chip, run cell, message, Context and Next, and
 * Retry dispatch from the server's affordance; everything from server data.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeCommandRead, AiNativeExperimentDetail, AiNativePacingReceipt, SessionSnapshot } from "../api/types";
import { verifyPath } from "../routes";
import { pacingActiveOf, pacingWaitLine, probePacingReason, utcTime, VERIFY_TIMING } from "../state/verify";
import { json, listPage, r3Sources, s5ApprovedDetail, s5Command, s5ReadyPlan, s5Snapshot, s5Summary, session, SID, S5_CMD, S5_NOD, S5_PL, S5_RUN, S5_XPT } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const OTHER_RUN = "rrun_0123456789abcdef0123456789abcdef";
const OTHER_CMD = "cmd_otherrunaaaaaaaaaaaa";

type Body = Record<string, unknown> | undefined;
let calls: { url: string; method: string; body: Body }[] = [];

interface Server {
  snapshot: SessionSnapshot;
  detail: AiNativeExperimentDetail;
  command: AiNativeCommandRead;
  onRetry: (body: Body) => Response;
}
let server: Server;

function deferReceipt(): AiNativePacingReceipt {
  return {
    pacing_id: "pcr_pacingwaitaaaaaaaaa",
    experiment_id: S5_XPT,
    plan_revision_id: S5_PL,
    node_id: S5_NOD,
    decision: "DEFER",
    reason_code: "PACING_RUN_ACTIVE",
    limit: 1,
    active: [{ command_id: OTHER_CMD, run_id: OTHER_RUN, state: "ADMITTED", native_status: "RUNNING", observed_at_utc_ms: 1790000100000 }],
    at_utc_ms: 1790000100000,
  };
}

/** The deferred probe: READY · PACING_RUN_ACTIVE, the server's retry row enabled (READY, no live lease, approval VALID). */
function deferredServer(options: { reason?: string | null; pacing?: AiNativePacingReceipt[] | null } = {}): Server {
  const reason = options.reason === undefined ? "PACING_RUN_ACTIVE" : options.reason;
  const command: AiNativeCommandRead = { ...s5Command("ready"), reason_code: reason, next_action_ids: ["commands.retry_dispatch"] };
  const base = s5ApprovedDetail("ready");
  const detail: AiNativeExperimentDetail = { ...base, commands: [s5Summary(command)], ...(options.pacing === null ? {} : { pacing: options.pacing ?? [deferReceipt()] }) };
  const snapshot = s5Snapshot({ approval: "VALID", command: s5Summary(command), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
  snapshot.available_actions = snapshot.available_actions.map((row) => (row.action_id === "commands.retry_dispatch" ? { ...row, enabled: true, reason_code: "AI_NATIVE_REASON_NONE" } : row));
  return { snapshot, detail, command, onRetry: () => json(409, { error: { code: "COMMAND_NOT_RETRYABLE", message: "x" }, request_id: "r" }) };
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
      if (url.includes("/snapshot")) return json(200, s.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/experiments?`)) return json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [s.detail.experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      if (url === `${API}/experiments/${S5_XPT}`) return json(200, s.detail, { ETag: s.detail.etag });
      if (url.startsWith(`${API}/plans/`)) return json(200, s5ReadyPlan());
      if (url === `${API}/commands/${S5_CMD}/dispatch` && method === "POST") return s.onRetry(body);
      if (url === `${API}/commands/${S5_CMD}`) return json(200, s.command, { ETag: s.command.etag });
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], []));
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

const chipText = () => document.querySelector("[data-activity-chip]")?.textContent ?? "";
const resultValue = (key: string) => document.querySelector(`[data-result="${key}"] .v`)?.textContent ?? null;
const resultNote = (key: string) => document.querySelector(`[data-result="${key}"] .n`)?.textContent ?? null;
const nextText = () => document.querySelector("[data-next-line]")?.textContent ?? "";
const messageText = () => document.querySelector("[data-entry='experiment'] .txt")?.textContent ?? "";
const contextRun = () => {
  const panel = document.querySelector("[data-context-panel]") as HTMLElement | null;
  const key = panel ? [...panel.querySelectorAll(".k")].find((el) => el.textContent === "run") : null;
  return key?.parentElement?.querySelector(".v")?.textContent ?? null;
};
const ctaReason = () => document.querySelector("[data-header-cta] [data-reason]")?.textContent ?? "";
const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));

const WAIT = `waiting · another run of yours was in flight at ${utcTime(1790000100000)} · ${OTHER_RUN} · FIXTURE RUNNING · PACING_RUN_ACTIVE · nothing submitted`;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  VERIFY_TIMING.pollFirstMs = 30;
  VERIFY_TIMING.pollMaxMs = 60;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  VERIFY_TIMING.pollFirstMs = 2000;
  VERIFY_TIMING.pollMaxMs = 10000;
});

describe("S12-P12 pacing wait · selectors", () => {
  it("reads the wait only from a READY command with a pacing reason", () => {
    expect(probePacingReason({ state: "READY", reason_code: "PACING_RUN_ACTIVE" })).toBe("PACING_RUN_ACTIVE");
    expect(probePacingReason({ state: "READY", reason_code: "PACING_STATUS_NOT_READABLE" })).toBe("PACING_STATUS_NOT_READABLE");
    expect(probePacingReason({ state: "READY", reason_code: null })).toBeNull();
    expect(probePacingReason({ state: "READY", reason_code: "DISPATCH_PAUSED" })).toBeNull(); // the pause copy owns it
    expect(probePacingReason({ state: "ADMITTED", reason_code: "PACING_RUN_ACTIVE" })).toBeNull();
    expect(probePacingReason(null)).toBeNull();
  });

  it("names the newest DEFER receipt's runs; no receipts is a typed absence, never an empty list", () => {
    const label = (id: string) => id;
    expect(pacingActiveOf([deferReceipt()], S5_NOD, label)).toEqual({ at: 1790000100000, active: [`${OTHER_RUN} RUNNING`] });
    expect(pacingActiveOf(undefined, S5_NOD, label)).toBeNull();
    expect(pacingActiveOf([{ ...deferReceipt(), decision: "DISPATCH" }], S5_NOD, label)).toBeNull();
    expect(pacingWaitLine("PACING_RUN_ACTIVE", null)).toBe("waiting · another run of yours was in flight · active run not published · PACING_RUN_ACTIVE · nothing submitted");
    expect(pacingWaitLine("PACING_STATUS_NOT_READABLE", { at: 1790000100000, active: [] })).toBe(`waiting · the status of your other run was not readable at ${utcTime(1790000100000)} · no active run listed · PACING_STATUS_NOT_READABLE · nothing submitted`);
  });
});

describe("S12-P12 pacing wait · 04 single probe", () => {
  it("names the server's pacing reason and the active run on chip, run cell, message, Context and Next; nothing is sent by itself", async () => {
    serve(deferredServer());
    renderVerify();
    await waitFor(() => expect(chipText()).toBe("waiting · pacing"));
    expect(resultValue("run_id")).toBe("UNBOUND");
    expect(resultNote("run_id")).toBe(WAIT);
    expect(messageText()).toBe(`Approved, not sent: ${WAIT}. Nothing is sent by itself; Retry dispatch asks the server again once that run has ended.`);
    expect(nextText()).toBe("Next: Retry dispatch once your other run has ended → 05 Read");
    expect(ctaReason()).toBe("approved · waiting on pacing · nothing submitted");
    expect(document.body.textContent).not.toContain("admission pending");
    expect(nextText()).not.toContain("wait for admission");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(posts("/dispatch")).toHaveLength(0); // never automatic
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(contextRun()).toBe(`UNBOUND · ${WAIT}`);
  });

  it("Retry dispatch: a 409 DISPATCH_PACING_ACTIVE is said with the active run; after that run ends the next click binds the admitted run", async () => {
    const state = deferredServer();
    let n = 0;
    state.onRetry = () => {
      n += 1;
      if (n === 1) return json(409, { error: { code: "DISPATCH_PACING_ACTIVE", message: "Another run of yours is still active; nothing was sent." }, details: { active_run_ids: [OTHER_RUN] }, request_id: "r" });
      const admitted = s5Command("admitted");
      state.command = admitted;
      state.detail = { ...s5ApprovedDetail("admitted"), pacing: [deferReceipt()] };
      state.snapshot = s5Snapshot({ approval: "VALID", command: s5Summary(admitted), approve: { enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" } });
      return json(202, { schema_version: "ai_native.command_dispatch.v1", label: "202 · dispatch intent · not a run", command: s5Summary(admitted), dispatch: { outcome: "ADMITTED", reason_code: null }, replayed: false });
    };
    serve(state);
    renderVerify();
    await waitFor(() => expect(chipText()).toBe("waiting · pacing"));
    const retry = screen.getByRole("button", { name: "Retry dispatch" }) as HTMLButtonElement;
    expect(retry.disabled).toBe(false);

    fireEvent.click(retry);
    await waitFor(() => expect(document.querySelector("[data-verify-refusal]")?.textContent ?? "").toContain("DISPATCH_PACING_ACTIVE"));
    expect(document.querySelector("[data-verify-refusal]")?.textContent).toContain(`${OTHER_RUN} · FIXTURE still active`);
    expect(posts(`/commands/${S5_CMD}/dispatch`)).toHaveLength(1);
    expect(resultValue("run_id")).toBe("UNBOUND");

    fireEvent.click(screen.getByRole("button", { name: "Retry dispatch" }));
    await waitFor(() => expect(resultValue("run_id")).toBe(`${S5_RUN} · FIXTURE`));
    expect(posts(`/commands/${S5_CMD}/dispatch`)).toHaveLength(2);
    const [first, second] = posts(`/commands/${S5_CMD}/dispatch`);
    expect(first.body).toMatchObject({ expected_command_seq: 1 });
    expect(second.body).toMatchObject({ expected_command_seq: 1 });
    expect(chipText()).not.toBe("waiting · pacing");
    expect(screen.queryByRole("button", { name: "Retry dispatch" })).toBeNull();
  });

  it("without published pacing receipts the run is a typed absence; a READY command without a pacing reason keeps the intent copy", async () => {
    serve(deferredServer({ pacing: null }));
    const first = renderVerify();
    await waitFor(() => expect(chipText()).toBe("waiting · pacing"));
    expect(resultNote("run_id")).toBe("waiting · another run of yours was in flight · active run not published · PACING_RUN_ACTIVE · nothing submitted");
    first.unmount();

    serve(deferredServer({ reason: null }));
    renderVerify();
    await waitFor(() => expect(chipText()).toBe("approved"));
    expect(resultNote("run_id")).toBe("admission pending");
    expect(nextText()).toBe("Next: wait for admission → 05 Read");
    expect(screen.queryByRole("button", { name: "Retry dispatch" })).toBeNull();
  });
});
