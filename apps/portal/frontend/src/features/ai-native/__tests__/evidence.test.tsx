/**
 * NA-05 slice, frontend: the evidence card (REAL / FIXTURE label, typed
 * absences, the Evidence Hub link), the conversation rebuilt from the
 * Activity read after a reload, the Choose run pin (one RUN ref, the previous
 * one unpinned in the same context.update) and the session-level fixture
 * notice.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent, SessionSnapshot } from "../api/types";
import { pinnedRunOf, runPinPatch } from "../screens/ChooseRunCard";
import { CLAIMS_NOT_READ, EvidenceCard, FIXTURE_NOTICE, NOT_PUBLISHED, REVISION_ABSENT } from "../screens/EvidenceCard";
import { applyActivityItem, conversationEntries, EMPTY_PROJECTION } from "../state/conversation";
import {
  AGENT_TRN,
  ev,
  evidenceCard,
  json,
  listPage,
  RUN_A,
  RUN_B,
  session,
  SID,
  snapshot,
  snapshotWithEvidence,
  TID,
  TRN,
  toolCompletedWithCard,
  CARD_REVISION, // S10-A1 (F5-35)
} from "./fixtures";

type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

let calls: { url: string; method: string; body: unknown }[] = [];

function mockFetch(handler: Handler) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: (init?.method ?? "GET").toUpperCase(), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return handler(url, init);
    }),
  );
}

function renderCard(card = evidenceCard()) {
  return render(
    <MemoryRouter>
      <EvidenceCard card={card} />
    </MemoryRouter>,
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

const userTurn = { ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: "cm-evidence-01", text: "Read the evidence of the pinned run", mode: "ASK", created_at_utc_ms: 1760000001000 }, 1), turn_id: TRN, attempt_id: null } as AiNativeEvent;
const agent = (event: AiNativeEvent) => ({ ...event, turn_id: AGENT_TRN }) as AiNativeEvent;
const ACTIVITY: AiNativeEvent[] = [
  userTurn,
  agent(ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, 2)),
  agent(ev("tool.call.requested", { tool_call_id: "tc_read_evidence_1", name: "research.read_evidence", effect_class: "READ_AUTHORIZED", arguments_complete: true, checkpoint_id: "chk_aaaaaaaaaaaaaaaaaaaa", summary: null }, 3)),
  agent(ev("turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_interaction_id: null, notices: [] }, 4)),
  toolCompletedWithCard(5),
  agent(ev("turn.started", { step_index: 1, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "TOOL_RESULTS" }, 6)),
  agent(ev("text.delta", { step_index: 1, block_index: 0, text: `Evidence of ${RUN_A} is COMPLETE.` }, 7)),
  agent(ev("turn.completed", { terminal_reason: "END_TURN", pending_interaction_id: null, notices: [] }, 8)),
];

const RUN_PAGE = {
  schema_version: "research.run-library.v1",
  read_authority: "PORTAL_PERSISTED_RESEARCH",
  items: [
    { run_id: RUN_A, display_label: "R-WFO-1", status: "COMPLETED", status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } }, created_at_utc_ms: 1760000000000 },
    { run_id: RUN_B, display_label: null, status: "RUNNING", status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } }, created_at_utc_ms: 1760000500000 },
  ],
  page: { limit: 50, total_rows: 2, filtered_rows: 2, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
};

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

/** A session route whose reads answer with this snapshot, this Activity and this run page. */
type Override = (url: string, init: RequestInit | undefined) => Response | undefined;

function sessionHandler(snap: SessionSnapshot, items: AiNativeEvent[], extra?: Override): Handler {
  return (url, init) => {
    const answer = extra?.(url, init);
    if (answer) return answer;
    if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "x", datasets: [] });
    if (url.startsWith("/api/v1/quantbt/runs")) return json(200, RUN_PAGE);
    if (url.includes("/snapshot")) return json(200, snap);
    if (url.includes("/activity")) return json(200, activityPage(items));
    return json(200, listPage([session()]));
  };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("evidence card", () => {
  it("labels a REAL run read, prints the values verbatim and links to the Evidence Hub", () => {
    renderCard();
    expect(screen.getByText("Evidence · REAL run").className).toContain("teal");
    expect(screen.getAllByText(RUN_A).length).toBeGreaterThan(0);
    expect(screen.getByText(CARD_REVISION)).toBeTruthy(); // S10-A1 (F5-35)
    expect(screen.getByText("readiness COMPLETE")).toBeTruthy();
    expect(screen.getByText("availability AVAILABLE")).toBeTruthy();
    /* A published zero is a value, not an absence. */
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByText("2025-10-09T08:53:21.000Z")).toBeTruthy();
    expect(screen.getByText(new Date(1760000000000).toISOString())).toBeTruthy();
    expect(screen.getByText(CLAIMS_NOT_READ)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open evidence" }).getAttribute("href")).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
  });

  it("labels a FIXTURE read in the warning tone and draws nulls as typed absences", () => {
    renderCard(
      evidenceCard({
        source_kind: "FIXTURE",
        revision: null,
        etag: null,
        readiness: "NOT_READY",
        availability: { state: "NOT_PUBLISHED", reason_code: "PENDING_RUN_EVIDENCE" },
        data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: null },
      }),
    );
    expect(screen.getByText("Evidence · FIXTURE").className).toContain("gold");
    expect(screen.queryByText("Evidence · REAL run")).toBeNull();
    expect(screen.getByText(REVISION_ABSENT).className).toContain("absent");
    expect(screen.getAllByText(NOT_PUBLISHED)).toHaveLength(4);
    for (const cell of screen.getAllByText(NOT_PUBLISHED)) expect(cell.className).toContain("absent");
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.queryByText("N/A")).toBeNull();
    expect(screen.queryByText("-")).toBeNull();
    expect(screen.getByText("PENDING_RUN_EVIDENCE")).toBeTruthy();
  });
});

describe("conversation rebuild", () => {
  it("folds a tool.call.completed with a card into an evidence entry at its sequence, once", () => {
    const state = [...ACTIVITY, toolCompletedWithCard(9)].reduce(applyActivityItem, EMPTY_PROJECTION);
    const entries = conversationEntries(state);
    /* The empty tool-round step is not drawn; the answer is a segment after the card, not glued above it. */
    expect(entries.map((entry) => entry.kind)).toEqual(["turn", "evidence", "turn"]);
    const card = entries[1];
    expect(card.kind === "evidence" && [card.order, card.evidence.card.run_id, card.evidence.toolCallId]).toEqual([5, RUN_A, "tc_read_evidence_1"]);
    const last = entries[2];
    expect(last.kind === "turn" && last.turn.text).toBe(`Evidence of ${RUN_A} is COMPLETE.`);
    expect(state.evidence).toHaveLength(1);
  });

  it("leaves no empty answering bubble when the tool step was not closed before the card", () => {
    const unclosed = ACTIVITY.filter((event) => event.sequence !== 4);
    const entries = conversationEntries(unclosed.reduce(applyActivityItem, EMPTY_PROJECTION));
    expect(entries.map((entry) => entry.kind)).toEqual(["turn", "evidence", "turn"]);
  });

  it("keeps a tool call without a card as an Activity row only", () => {
    const failed = agent(ev("tool.call.completed", { tool_call_id: "tc_2", name: "research.read_evidence", outcome: "DENIED", operation_receipt_ref: null, truncated: false, failure_code: "TOOL_REF_NOT_PINNED", summary: null }, 2));
    const state = [userTurn, failed].reduce(applyActivityItem, EMPTY_PROJECTION);
    expect(state.evidence).toEqual([]);
    expect(conversationEntries(state).some((entry) => entry.kind === "evidence")).toBe(false);
  });

  it("draws the card again after a reload, from the Activity read alone", async () => {
    mockFetch(sessionHandler(snapshot({ event_cursor: 7 }), ACTIVITY));
    const first = renderAt(`/research/quantbt/ai-native/s/${SID}`);
    expect(await screen.findByText("Evidence · REAL run")).toBeTruthy();
    first.unmount();
    window.sessionStorage.clear();
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    const label = await screen.findByText("Evidence · REAL run");
    const card = label.closest("[data-evidence-card]") as HTMLElement;
    expect(card.getAttribute("data-evidence-card")).toBe(RUN_A);
    expect(within(card).getByRole("link", { name: "Open evidence" }).getAttribute("href")).toBe(`/research/quantbt/runs/${RUN_A}/evidence`);
    expect(screen.getByText("Read the evidence of the pinned run")).toBeTruthy();
    expect(screen.getByText(`Evidence of ${RUN_A} is COMPLETE.`)).toBeTruthy();
    /* Card position: after the user's message, before the answer. */
    const order = [...document.querySelectorAll("[data-turn], [data-entry='evidence']")].map((node) => node.getAttribute("data-entry") ?? node.getAttribute("data-role"));
    expect(order).toEqual(["USER", "evidence", "AGENT"]);
  });
});

describe("Choose run", () => {
  it("builds one patch: pin the new RUN ref, unpin the previous one", () => {
    const pins = [
      { ref_kind: "DATASET" as const, ref: "crypto-binance-1m" },
      { ref_kind: "RUN" as const, ref: RUN_A },
    ];
    expect(pinnedRunOf(pins)).toBe(RUN_A);
    expect(runPinPatch(pins, RUN_B)).toEqual({ pin: [{ ref_kind: "RUN", ref: RUN_B }], unpin: [{ ref_kind: "RUN", ref: RUN_A }] });
    expect(runPinPatch(pins, RUN_A)).toBeNull();
    expect(runPinPatch([], RUN_A)).toEqual({ pin: [{ ref_kind: "RUN", ref: RUN_A }], unpin: [] });
  });

  it("dispatches context.update with the new RUN ref and unpins the previous RUN", async () => {
    const pinned = snapshot({ context: { ...snapshot().context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } });
    mockFetch(
      sessionHandler(pinned, [], (url, init) =>
        (init?.method ?? "GET").toUpperCase() === "PATCH" && url.endsWith("/context")
          ? json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: snapshot().context.manifest, pinned_refs: [{ ref_kind: "RUN", ref: RUN_B }] })
          : undefined,
      ),
    );
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    const row = (await screen.findByText(RUN_B)).closest("[data-run-row]") as HTMLElement;
    expect(within(row).getByText("RUNNING")).toBeTruthy();
    expect(screen.getByText(`pinned: ${RUN_A}`)).toBeTruthy();
    /* The pinned run shows a chip, not a button. */
    expect(screen.queryByRole("button", { name: `Pin run ${RUN_A}` })).toBeNull();
    const pin = screen.getByRole("button", { name: `Pin run ${RUN_B}` });
    expect(pin).toHaveProperty("disabled", false);
    await act(async () => {
      fireEvent.click(pin);
    });
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
      expected_revision: 1,
      pin: [{ ref_kind: "RUN", ref: RUN_B }],
      unpin: [{ ref_kind: "RUN", ref: RUN_A }],
    });
    expect(calls.find((call) => call.url.startsWith("/api/v1/quantbt/runs"))?.url).toContain("workspace_id=ws1");
  });

  it("offers no pin before a session exists and says why", async () => {
    mockFetch((url) => {
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "x", datasets: [] });
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, RUN_PAGE);
      return json(200, listPage([]));
    });
    renderAt("/research/quantbt/ai-native/start");
    expect(await screen.findByRole("button", { name: `Pin run ${RUN_A}` })).toHaveProperty("disabled", true);
    expect(screen.getByText(/Pin run · send a first message/)).toBeTruthy();
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("shows an empty run library as empty and a denied one as denied", async () => {
    mockFetch(sessionHandler(snapshot(), [], (url) => (url.startsWith("/api/v1/quantbt/runs") ? json(200, { ...RUN_PAGE, items: [] }) : undefined)));
    const first = renderAt(`/research/quantbt/ai-native/s/${SID}`);
    expect(await screen.findByText("The run library lists no run in this workspace.")).toBeTruthy();
    first.unmount();
    mockFetch(
      sessionHandler(snapshot(), [], (url) =>
        url.startsWith("/api/v1/quantbt/runs") ? json(403, { error: { code: "RESEARCH_WORKSPACE_FORBIDDEN", message: "no" }, request_id: "req-9" }) : undefined,
      ),
    );
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await waitFor(() => expect(document.querySelector("[data-research-panel='Run library']")?.getAttribute("data-state")).toBe("denied"));
    expect(screen.queryByRole("button", { name: /Pin run/ })).toBeNull();
  });
});

describe("session evidence source notice", () => {
  it("is shown only when the snapshot says FIXTURE", async () => {
    mockFetch(sessionHandler(snapshotWithEvidence("FIXTURE"), []));
    const fixture = renderAt(`/research/quantbt/ai-native/s/${SID}`);
    expect(await screen.findByText(FIXTURE_NOTICE)).toBeTruthy();
    fixture.unmount();

    mockFetch(sessionHandler(snapshotWithEvidence("REAL"), []));
    const real = renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    expect(screen.queryByText(FIXTURE_NOTICE)).toBeNull();
    real.unmount();

    mockFetch(sessionHandler(snapshot(), []));
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    expect(screen.queryByText(FIXTURE_NOTICE)).toBeNull();
  });
});
