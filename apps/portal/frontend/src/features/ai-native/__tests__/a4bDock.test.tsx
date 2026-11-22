/**
 * A4-B · QA-04 / F63 (DX-P4A-11, DX-P4A-22): the dock tools of 01 Start research and 05 Read results.
 *
 * UI_FIXTURE lane (fetch stubs, jsdom). Every tool is enabled exactly when its condition holds and otherwise disabled with the
 * real reason, never a hi-fi string:
 *
 *   tool              screen   condition (enabled when)                                    reason source when disabled
 *   Check             01, 05   a session, its snapshot read, `authoring.validate` enabled   server row (reason_code → sentence, detail)
 *   Update chart      01, 05   … `preview.request` enabled                                 server row · absent row: "… is not offered"
 *   Review changes    01, 05   … `proposal.apply` enabled                                  server row
 *   Run with QuantBT  01, 05   … `experiments.approve` enabled                             server row
 *   Open in Compare   05       an alpha and a run pinned, the run's evidence published     local precondition (COMPARE_*, evidence pending)
 *   Expand            05       a run pinned, its evidence published                        local precondition (no run, evidence pending)
 *
 * The four routed tools still open the focus where each works (navigation.resolve): 03, 02, 02, 04. Nothing is posted.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { ActionAffordance, SessionSnapshot } from "../api/types";
import { AI_NATIVE_START, sessionPath } from "../routes";
import { COMPARE_NO_ALPHA, EVIDENCE_PENDING_REASON } from "../screens/ReadResults";
import { startDockStatus } from "../screens/StartResearch";
import { reasonText } from "../state/axes";
import { DOCK_SESSION_WAIT } from "../state/drafts";
import { affordance, json, listPage, readFixture, RUN_A, session, SID, snapshot, type ReadFixture } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_a4b" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const ROUTED = ["Check", "Update chart", "Review changes", "Run with QuantBT"] as const;
const ACTION_OF: Record<(typeof ROUTED)[number], string> = {
  Check: "authoring.validate",
  "Update chart": "preview.request",
  "Review changes": "proposal.apply",
  "Run with QuantBT": "experiments.approve",
};
const LANDS: Record<(typeof ROUTED)[number], string> = {
  Check: `/research/quantbt/ai-native/refine/${SID}`,
  "Update chart": `/research/quantbt/ai-native/write/${SID}`,
  "Review changes": `/research/quantbt/ai-native/write/${SID}`,
  "Run with QuantBT": `/research/quantbt/ai-native/verify/${SID}`,
};

/** The four rows as a fresh session (no draft, no proposal, no plan) gets them from the server's projection. */
const FRESH_ROWS: ActionAffordance[] = [
  affordance({ action_id: "authoring.validate", enabled: false, reason_code: "AI_NATIVE_REASON_NO_DRAFT", effect_class: "PREVIEW_CANDIDATE" }),
  affordance({ action_id: "preview.request", enabled: false, reason_code: "AI_NATIVE_REASON_NO_DRAFT", effect_class: "PREVIEW_CANDIDATE" }),
  affordance({ action_id: "proposal.apply", enabled: false, reason_code: "AI_NATIVE_REASON_NO_DRAFT", effect_class: "APPLY_WORKSPACE" }),
  affordance({ action_id: "experiments.approve", enabled: false, reason_code: "AI_NATIVE_REASON_NO_EXPERIMENT", reason_detail: "no plan to approve · prepare an experiment first", effect_class: "APPROVE_DISPATCH" }),
];
/** The same four once there is a draft, a proposal and a READY plan: every one enabled. */
const OPEN_ROWS: ActionAffordance[] = FRESH_ROWS.map((row) => ({ ...row, enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: undefined }));
const DRAFT = { draft_id: "dr_aaaaaaaaaaaaaaaaaaaa", head_seq: 2, owned: true, locked: false } as unknown as SessionSnapshot["axes"]["draft"];

type Call = { url: string; method: string };
let calls: Call[] = [];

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

/** 01: one session whose snapshot is `snap` (or never answers, with `hold`). */
function serveStart(snap: SessionSnapshot | null) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method });
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/snapshot")) return snap === null ? new Promise<Response>(() => undefined) : json(200, snap);
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}

/** 05: the read fixture of one view (`available` = published evidence, `historical` = the run's evidence still pending). */
function serveRead(fixture: ReadFixture) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method });
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
      if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(fixture.requestedSpec.status, fixture.requestedSpec.body);
      if (url.includes("/exposures")) return json(200, fixture.exposures);
      if (url.includes("/profiles/")) return json(200, fixture.profile);
      if (url.includes("/snapshot")) return json(200, fixture.snapshot);
      if (url.includes("/activity")) {
        const items = fixture.activity;
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: items.length ? items[items.length - 1]!.sequence : 0, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    }),
  );
}
const withRows = (fixture: ReadFixture, rows: ActionAffordance[]): ReadFixture => ({ ...fixture, snapshot: { ...fixture.snapshot, available_actions: [...fixture.snapshot.available_actions, ...rows] } });

function tool(group: string, name: string) {
  const button = within(screen.getByRole("group", { name: group })).getByRole("button", { name }) as HTMLButtonElement;
  const describedBy = button.getAttribute("aria-describedby");
  const reason = describedBy ? document.getElementById(describedBy) : null;
  return { button, reason: reason?.textContent ?? null, kind: reason?.getAttribute("data-reason-kind") ?? null };
}
const writes = () => calls.filter((call) => call.method !== "GET");

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("A4-B · 01 dock tools (QF-01-14)", () => {
  it("cold (no session): every tool is disabled, the reason says it opens from a session", async () => {
    serveStart(snapshot());
    renderAt(AI_NATIVE_START);
    await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
    for (const name of ROUTED) {
      const { button, reason, kind } = tool("Dock tools", name);
      expect(button.disabled, name).toBe(true);
      expect(reason, name).toBe(`${name} · opens from a session`);
      expect(kind, name).toBe("PRECONDITION");
    }
    expect(document.body.textContent).toContain(startDockStatus(null, null));
  });

  it("a session whose snapshot is not read yet: every tool waits, disabled with the local wait, never enabled beside an unknown", async () => {
    serveStart(null);
    renderAt(sessionPath(SID));
    await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
    for (const name of ROUTED) {
      const { button, reason, kind } = tool("Dock tools", name);
      expect(button.disabled, name).toBe(true);
      expect(reason, name).toBe(`${name} · ${DOCK_SESSION_WAIT}`);
      expect(kind, name).toBe("PRECONDITION");
    }
  });

  it("a fresh session (no draft, no proposal, no plan): every tool is disabled with the server row's own reason and detail; the status line agrees", async () => {
    serveStart(snapshot({ available_actions: [affordance(), ...FRESH_ROWS] }));
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    for (const name of ROUTED) {
      const row = FRESH_ROWS.find((item) => item.action_id === ACTION_OF[name])!;
      const { button, reason, kind } = tool("Dock tools", name);
      expect(button.disabled, name).toBe(true);
      expect(reason, name).toBe(`${name} · ${reasonText(row.reason_code)}`);
      expect(kind, name).toBe("SOURCE_INVALID");
      fireEvent.click(button);
    }
    const tools = screen.getByRole("group", { name: "Dock tools" });
    expect(within(tools).getByText("no plan to approve · prepare an experiment first")).toBeTruthy();
    expect(document.body.textContent).toContain(startDockStatus(SID, null));
    expect(where()).toBe(sessionPath(SID));
    expect(writes()).toHaveLength(0);
  });

  it("a switched-off action (no row) and a not-permitted one keep their own reasons and kinds", async () => {
    const denied = affordance({ action_id: "proposal.apply", enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION", reason_detail: "only the draft owner writes in V1", effect_class: "APPLY_WORKSPACE" });
    serveStart(snapshot({ available_actions: [affordance(), OPEN_ROWS[0]!, denied, OPEN_ROWS[3]!] }));
    renderAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    expect(tool("Dock tools", "Check").button.disabled).toBe(false);
    expect(tool("Dock tools", "Update chart")).toMatchObject({ reason: "Update chart · preview.request is not offered in this session", kind: "NOT_ENABLED" });
    expect(tool("Dock tools", "Review changes")).toMatchObject({ reason: `Review changes · ${reasonText("AI_NATIVE_REASON_PERMISSION")}`, kind: "NOT_PERMITTED" });
    expect(tool("Dock tools", "Run with QuantBT").button.disabled).toBe(false);
  });

  it("with a draft and every row enabled each tool is enabled with no reason and opens the focus where it works; nothing is posted", async () => {
    for (const name of ROUTED) {
      serveStart(snapshot({ available_actions: [affordance(), ...OPEN_ROWS], axes: { ...snapshot().axes, draft: DRAFT } }));
      renderAt(sessionPath(SID));
      await screen.findByText(/snapshot 4/);
      const { button, reason } = tool("Dock tools", name);
      expect(button.disabled, name).toBe(false);
      expect(reason, name).toBeNull();
      expect(button.getAttribute("data-open-focus"), name).toBe(name === "Check" ? "ai_native_refine" : name === "Run with QuantBT" ? "ai_native_verify" : "ai_native_write");
      fireEvent.click(button);
      await waitFor(() => expect(where(), name).toBe(LANDS[name]));
      expect(writes(), name).toHaveLength(0);
      cleanup();
      vi.unstubAllGlobals();
    }
  });
});

describe("A4-B · 05 dock tools (QF-05-21)", () => {
  async function openRead(fixture: ReadFixture) {
    serveRead(fixture);
    renderAt(`/research/quantbt/ai-native/read-results/${SID}`);
    await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector("[data-results-grid] [data-result-row]")).not.toBeNull());
  }

  it("the routed tools follow the same server rows as 01: disabled with the row's reason when it is off, open when it is on", async () => {
    await openRead(withRows(readFixture("available"), FRESH_ROWS));
    for (const name of ROUTED) {
      const row = FRESH_ROWS.find((item) => item.action_id === ACTION_OF[name])!;
      const { button, reason } = tool("Results toolbar", name);
      expect(button.disabled, name).toBe(true);
      expect(reason, name).toBe(`${name} · ${reasonText(row.reason_code)}`);
    }
    cleanup();
    vi.unstubAllGlobals();
    await openRead(withRows(readFixture("available"), OPEN_ROWS));
    for (const name of ROUTED) expect(tool("Results toolbar", name).button.disabled, name).toBe(false);
    fireEvent.click(tool("Results toolbar", "Check").button);
    await waitFor(() => expect(where()).toBe(LANDS.Check));
    expect(writes()).toHaveLength(0);
  });

  it("while the run's evidence is pending the readout tools (Open in Compare, Expand) are disabled with the evidence reason", async () => {
    await openRead(withRows(readFixture("historical"), OPEN_ROWS));
    for (const name of ["Open in Compare", "Expand"]) {
      const { button, reason, kind } = tool("Results toolbar", name);
      expect(button.disabled, name).toBe(true);
      expect(reason, name).toBe(`${name} · ${EVIDENCE_PENDING_REASON}`);
      expect(kind, name).toBe("SOURCE_INVALID");
    }
  });

  it("once the run's evidence is published the readout tools are enabled: Expand opens the results table, Compare its picker", async () => {
    await openRead(withRows(readFixture("available"), OPEN_ROWS));
    const expand = tool("Results toolbar", "Expand");
    expect(expand.button.disabled).toBe(false);
    expect(expand.reason).toBeNull();
    fireEvent.click(expand.button);
    expect(await screen.findByRole("dialog", { name: "Results table" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Results table" }), { key: "Escape" });
    expect(tool("Results toolbar", "Open in Compare").button.disabled).toBe(false);
  });

  it("without an alpha pin Compare keeps its own reason before any evidence reason", async () => {
    const fixture = readFixture("historical");
    await openRead({ ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } } });
    expect(tool("Results toolbar", "Open in Compare").reason).toBe(`Open in Compare · ${COMPARE_NO_ALPHA}`);
  });
});
