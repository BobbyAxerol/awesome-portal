/**
 * F2 fixes on 00/01 against mocked same-origin reads (QA report B1–B7,
 * DX-39…DX-50, F2-04…F2-08): sequence-ordered conversation, the composer and
 * Activity control rows, the Choose data card staying in place, range presets
 * waiting for a dataset, Retry after Stop, closed question cards, the Context
 * tab, toolbar reasons, snapshot invalidation and the persisted mode; F3
 * N1 (composer reason line), N3 (question card before the snapshot) and
 * DX-52 (`turns.retry`).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent, Interaction } from "../api/types";
import { AI_NATIVE_ROOT, resolveNavigationTarget } from "../routes";
import { InteractionCard } from "../screens/InteractionCard";
import { RANGE_REASON, RETRY_ABSENT } from "../screens/StartResearch";
import { SNAPSHOT_EVENTS } from "../state/ConversationStore";
import { affordance, AGENT_TRN, ATT, ev, json, listPage, session, snapshot, SID, TID, TRN } from "./fixtures";

type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

const CATALOG = {
  schema_version: "research.dataset-catalog.v1",
  coverage_rule: "month partitions",
  datasets: [
    {
      dataset_id: "crypto-binance-1m",
      venue: "Binance futures candles",
      availability: "available",
      unavailable_reason: null,
      source_class: "historical",
      usage_scopes: ["research"],
      excluded_scopes: [],
      source_timezone: "UTC",
      calendar_policy: "CRYPTO_24_7",
      timeframes: ["1h", "4h", "1d"],
      symbols: { state: "PUBLISHED", reason: null, total: 1, truncated: false, items: [{ symbol: "BTCUSDT", contract_kind: "PERPETUAL", coverage: null }] },
    },
  ],
};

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

function activityPage(items: unknown[]) {
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: items.length, as_of_utc_ms: 1 };
}

/** A session route with the given Activity items and snapshot. */
function sessionRoute(items: unknown[], snap = snapshot(), extra: Handler = () => json(404, {})) {
  mockFetch((url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
    if (method !== "GET" || url.includes("/usage")) return extra(url, init);
    if (url.includes("/snapshot")) return json(200, snap);
    if (url.includes("/activity")) return json(200, activityPage(items));
    return json(200, listPage([session()]));
  });
}

const agent = (event: AiNativeEvent, attempt = ATT) => ({ ...event, turn_id: AGENT_TRN, attempt_id: attempt }) as AiNativeEvent;
const accepted = (sequence: number) =>
  ({
    ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: "cm-f2-0001", text: "Why does the gate fire late?", mode: "ASK", created_at_utc_ms: 1760000001000 }, sequence),
    turn_id: TRN,
    attempt_id: null,
  }) as AiNativeEvent;
const started = (sequence: number, step = 0) =>
  agent(ev("turn.started", { step_index: step, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: step === 0 ? "NONE" : "INTERACTION_RESULT" }, sequence));
const delta = (sequence: number, text: string, step = 0) => agent(ev("text.delta", { step_index: step, block_index: 0, text }, sequence));

const QUESTION: Interaction = {
  schema_version: "ai_native.user_interaction.v1",
  interaction_id: "int_aaaaaaaaaaaaaaaaaaaa",
  task_id: TID,
  turn_id: AGENT_TRN,
  revision: 1,
  context_revision: 1,
  kind: "clarification",
  status: "AWAITING_USER",
  title: "Chon dieu can kiem truoc",
  questions: [
    {
      id: "research_focus",
      type: "single_choice",
      options: [
        { id: "gate_timing", label: "Gate timing" },
        { id: "entry_timing", label: "Entry timing" },
      ],
      allow_free_text: false,
      required: false,
    },
  ],
  effect: "CONTEXT_ONLY",
  answers: null,
  answered_at_utc_ms: null,
  created_at_utc_ms: 1760000004000,
} as Interaction;

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, ((message: MessageEvent<string>) => void)[]>();
  onmessage: ((message: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(name: string, listener: (message: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  close() {}
  emit(data: unknown) {
    for (const listener of this.listeners.get("ai_native.event") ?? []) listener({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  FakeEventSource.instances = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function before(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe("conversation order (B1, B2, B3)", () => {
  it("renders the question card in place and the continuation as a separate, answering segment", async () => {
    const items = [
      accepted(1),
      started(2),
      delta(3, "Can chon dieu can kiem truoc."),
      agent(ev("interaction.requested", { interaction: QUESTION }, 4)),
      agent(ev("turn.completed", { terminal_reason: "AWAITING_INTERACTION", pending_interaction_id: QUESTION.interaction_id, notices: [] }, 5)),
      agent(ev("interaction.answered", { interaction_id: QUESTION.interaction_id, revision: 1, status: "ANSWERED", answered_at_utc_ms: 1760000006000 }, 6)),
      started(7, 1),
      delta(8, "Se doc evidence ve do tre gate.", 1),
    ];
    sessionRoute(items, snapshot({ event_cursor: 8, axes: { ...snapshot().axes, task: "RUNNING" } }));
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    const pre = await screen.findByText("Can chon dieu can kiem truoc.");
    const continuation = screen.getByText("Se doc evidence ve do tre gate.");
    const card = document.querySelector(`[data-interaction="${QUESTION.interaction_id}"]`) as Element;
    expect(pre).not.toBe(continuation);
    expect(pre.textContent).toBe("Can chon dieu can kiem truoc.");
    expect(before(screen.getByText("Why does the gate fire late?"), pre)).toBe(true);
    expect(before(pre, card)).toBe(true);
    expect(before(card, continuation)).toBe(true);
    expect(within(card as HTMLElement).getByText("ANSWERED")).toBeTruthy();
    const segment = continuation.closest("[data-turn]") as HTMLElement;
    expect(segment.className).toContain("an-cont");
    expect(within(segment).getByRole("separator")).toBeTruthy();
    expect(within(segment).getByText("answering")).toBeTruthy();
  });
});

describe("composer row (B4, DX-45)", () => {
  it("keeps + · Ask · Build · note · Stop · Send in one row and every reason on the line under it", async () => {
    mockFetch((url) => (url.startsWith("/api/v1/research/datasets") ? json(200, CATALOG) : json(200, listPage([]))));
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByText("crypto-binance-1m");
    const row = document.querySelector(".an-composer-row") as HTMLElement;
    const names = within(row)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["Actions", "Ask", "Build", "Stop", "Send"]);
    expect(within(row).getByText("Build does not run QuantBT by itself")).toBeTruthy();
    expect(row.querySelector("[data-reason], .an-reason, details")).toBeNull();
    const stop = within(row).getByRole("button", { name: "Stop" });
    const line = document.getElementById(stop.getAttribute("aria-describedby") as string) as HTMLElement;
    expect(line.className).toContain("an-composer-reason");
    // S11-A1 (sweep): 01 has its nine Actions rows, so `+` is enabled and only Stop has a reason.
    expect(line.textContent).toBe("Stop · agent idle");
    expect(within(row).getByRole("button", { name: "Actions" })).toHaveProperty("disabled", false);
    expect(within(row).getByRole("button", { name: "Send" })).toHaveProperty("disabled", false);
  });

  it("puts Back to layout inside the composer row of the expanded conversation", async () => {
    mockFetch((url) => (url.startsWith("/api/v1/research/datasets") ? json(200, CATALOG) : json(200, listPage([]))));
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByText("crypto-binance-1m");
    fireEvent.click(screen.getByRole("button", { name: "Expand conversation" }));
    const dialog = screen.getByRole("dialog", { name: "Conversation · expanded" });
    const row = dialog.querySelector(".an-composer-row") as HTMLElement;
    expect(within(row).getByRole("button", { name: "Back to layout" })).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Back to layout" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("composer reason line (N1)", () => {
  it("keeps the whole reason on a two-line wrapping line under the row, with details below it", async () => {
    const busy = snapshot({
      event_cursor: 3,
      axes: { ...snapshot().axes, task: "RUNNING" },
      selected: { task_id: TID, turn_id: AGENT_TRN, run_ref: null, lane: null, revision: null },
      available_actions: [
        affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: "task RUNNING · stop it or wait for the reply" }),
        affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "TASK_CONTROL" }),
      ],
    });
    sessionRoute([accepted(1), started(2), delta(3, "thinking")], busy);
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    const composer = document.querySelector("[data-composer]") as HTMLElement;
    const row = composer.querySelector(".an-composer-row") as HTMLElement;
    const send = within(row).getByRole("button", { name: "Send" });
    expect(send).toHaveProperty("disabled", true);
    const line = document.getElementById(send.getAttribute("aria-describedby") as string) as HTMLElement;
    expect(line.className).toContain("an-composer-reason");
    /* The whole reason is in the DOM: every disabled control and its words, nothing cut. */
    const text = "Send · the agent is answering · Stop it or wait for the reply"; // S11-A1 (sweep): `+` Actions is enabled on 01
    expect(line.textContent).toBe(text);
    expect(line.getAttribute("title")).toBe(text);
    /* The details disclosure is under the reason line, outside the flex row. */
    const details = composer.querySelector("[data-reason-detail]") as HTMLElement;
    expect(details.tagName).toBe("DETAILS");
    expect(row.contains(details)).toBe(false);
    expect(line.nextElementSibling).toBe(details);
    expect(details.textContent).toContain("Send · task RUNNING · stop it or wait for the reply");
  });

  it("styles the line to wrap to two lines and never shrink (CSS presence, like DX-41)", () => {
    const css = readFileSync(resolve(__dirname, "../aiNative.css"), "utf8");
    const block = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf("}", css.indexOf(`${selector} {`)));
    const reason = block(".an-composer-reason");
    expect(reason).toMatch(/flex:\s*none/);
    expect(reason).toMatch(/white-space:\s*normal/);
    expect(reason).toMatch(/-webkit-line-clamp:\s*2/);
    expect(reason).toMatch(/max-height:\s*26px/);
    expect(reason).not.toMatch(/(^|[^-])height:\s*13px/);
    expect(reason).not.toMatch(/text-overflow:\s*ellipsis/);
    expect(reason).not.toMatch(/white-space:\s*nowrap/);
    expect(block(".an-composer > .an-reason-detail")).toMatch(/flex:\s*none/);
  });
});

describe("Choose data, range presets, copy (B5, DX-40, DX-50)", () => {
  it("keeps the card after a dataset pick, defaults the clock to the catalog's first, and enables the presets", async () => {
    mockFetch((url) => (url.startsWith("/api/v1/research/datasets") ? json(200, CATALOG) : json(200, listPage([]))));
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByText("crypto-binance-1m");
    /* DX-40: disabled with the inline reason before any dataset is bound. */
    const preset = screen.getByRole("button", { name: "3M" });
    expect(preset).toHaveProperty("disabled", true);
    expect(document.getElementById(preset.getAttribute("aria-describedby") as string)?.textContent).toBe(RANGE_REASON);
    /* DX-50: catalog facts, the description line, and the typed admission chip. */
    expect(screen.getByText("Binance futures candles")).toBeTruthy();
    expect(screen.getByText("admission · not published")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "crypto-binance-1m" }));
    /* B5: the card is still there with its pickers. */
    expect(screen.getByRole("radio", { name: "crypto-binance-1m" }).getAttribute("aria-checked")).toBe("true");
    const clock = document.querySelector("[data-choose-data] .an-clock[aria-pressed='true']");
    expect(clock?.textContent).toBe("1h");
    fireEvent.click(screen.getByRole("button", { name: /BTCUSDT/ }));
    expect(screen.getByText("selected: crypto-binance-1m · BTCUSDT 1h")).toBeTruthy();
    expect(screen.getByRole("button", { name: "3M" })).toHaveProperty("disabled", false);
    expect(screen.queryByText(RANGE_REASON)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "3M" }));
    expect(screen.getByText("selected: crypto-binance-1m · BTCUSDT 1h · range 3M")).toBeTruthy();
  });

  it("refills the card from the session's pins after a reload", async () => {
    const pinned = snapshot({
      context: { ...snapshot().context, pinned_refs: [{ ref_kind: "DATASET", ref: "crypto-binance-1m" }, { ref_kind: "SYMBOL", ref: "BTCUSDT" }, { ref_kind: "CLOCK", ref: "4h" }] },
    });
    sessionRoute([], pinned);
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    expect(await screen.findByText("selected: crypto-binance-1m · BTCUSDT 4h")).toBeTruthy();
    expect(screen.getByRole("button", { name: "3M" })).toHaveProperty("disabled", false);
  });
});

describe("Retry after Stop (B6, DX-39)", () => {
  it("offers Retry turn under a stopped turn with the detail `stopped by you`, and retries the agent turn", async () => {
    const items = [
      accepted(1),
      started(2),
      delta(3, "thinking about it"),
      agent(ev("turn.cancelled", { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, 4)),
      agent(ev("task.state_changed", { task_id: TID, from: "RUNNING", to: "STOPPED", reason_code: "USER_STOP" }, 5)),
    ];
    const retryReceipt = {
      schema_version: "ai_native.turn_receipt.v1",
      replayed: false,
      turn: { turn_id: TRN, task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-f2-0001", text: "Why does the gate fire late?", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1, completed_at_utc_ms: 1 },
      task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 2, stopped_at_utc_ms: null },
      attempt: { attempt_id: "att_bbbbbbbbbbbbbbbbbbbb", turn_id: AGENT_TRN, ordinal: 2, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
    };
    sessionRoute(
      items,
      snapshot({
        event_cursor: 5,
        axes: { ...snapshot().axes, task: "STOPPED" },
        available_actions: [affordance(), affordance({ action_id: "turns.retry", target_ref: AGENT_TRN })],
      }),
      (url) => (url.endsWith("/retry") ? json(202, retryReceipt) : json(404, {})),
    );
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    const card = document.querySelector("[data-recover='stopped']") as HTMLElement;
    expect(within(card).getByText("stopped by you")).toBeTruthy();
    const retry = within(card).getByRole("button", { name: "Retry turn" });
    expect(retry).toHaveProperty("disabled", false);
    expect(retry.closest("[data-action-id]")?.getAttribute("data-action-id")).toBe("turns.retry");
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(calls.filter((call) => call.method !== "GET").map((call) => call.url)).toEqual([`/api/v1/quantbt/ai-native/turns/${AGENT_TRN}/retry`]);
  });
});

describe("question card before the next snapshot (N3)", () => {
  it("Skip is enabled on an open card before the next snapshot", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const stale = snapshot({
      event_cursor: 3,
      axes: { ...snapshot().axes, task: "RUNNING" },
      available_actions: [
        affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" }),
        affordance({ action_id: "interactions.reply", target_ref: null, enabled: false, reason_code: "AI_NATIVE_REASON_INTERACTION_STALE", effect_class: "CONTEXT_ONLY", required_inputs: ["answers"] }),
      ],
    });
    const replyResult = {
      schema_version: "ai_native.interaction_reply.v1",
      interaction: { ...QUESTION, status: "SKIPPED", answered_at_utc_ms: 1760000006000 },
      turn: null,
      replayed: false,
    };
    sessionRoute([accepted(1), started(2), delta(3, "Can chon dieu can kiem truoc.")], stale, (url) =>
      url.endsWith("/reply") ? json(200, replyResult) : json(404, {}),
    );
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const reads = () => calls.filter((call) => call.url.includes("/snapshot")).length;
    const readsBefore = reads();
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    await act(async () => {
      source.emit(agent(ev("interaction.requested", { interaction: QUESTION }, 4)));
    });
    /* No snapshot.invalidated yet: the snapshot still predates the card, the event decides. */
    expect(reads()).toBe(readsBefore);
    const card = document.querySelector(`[data-interaction="${QUESTION.interaction_id}"]`) as HTMLElement;
    const skip = within(card).getByRole("button", { name: "Skip" });
    expect(skip).toHaveProperty("disabled", false);
    expect(skip.getAttribute("aria-describedby")).toBeNull();
    expect(within(card).queryByText(/no open question/)).toBeNull();
    await act(async () => {
      fireEvent.click(skip);
    });
    const writes = calls.filter((call) => call.method === "POST");
    expect(writes.map((call) => call.url)).toEqual([`/api/v1/quantbt/ai-native/interactions/${QUESTION.interaction_id}/reply`]);
    expect(writes[0].body).toMatchObject({ revision: 1, skipped: true });
  });

  it("closes the card on interaction.answered before the snapshot arrives", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    sessionRoute([accepted(1), started(2), agent(ev("interaction.requested", { interaction: QUESTION }, 3))], snapshot({ event_cursor: 2 }));
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const card = () => document.querySelector(`[data-interaction="${QUESTION.interaction_id}"]`) as HTMLElement;
    expect(within(card()).getByRole("button", { name: "Skip" })).toHaveProperty("disabled", false);
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    await act(async () => {
      source.emit(agent(ev("interaction.answered", { interaction_id: QUESTION.interaction_id, revision: 1, status: "SKIPPED", answered_at_utc_ms: 1760000006000 }, 4)));
    });
    expect(within(card()).queryByRole("button", { name: "Skip" })).toBeNull();
    expect(within(card()).getByText("SKIPPED")).toBeTruthy();
  });

  it("follows the snapshot once it has read past the question", async () => {
    sessionRoute(
      [accepted(1), started(2), agent(ev("interaction.requested", { interaction: QUESTION }, 3))],
      snapshot({
        event_cursor: 5,
        available_actions: [
          affordance({ action_id: "interactions.reply", target_ref: null, enabled: false, reason_code: "AI_NATIVE_REASON_INTERACTION_STALE", effect_class: "CONTEXT_ONLY" }),
        ],
      }),
    );
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    const card = document.querySelector(`[data-interaction="${QUESTION.interaction_id}"]`) as HTMLElement;
    expect(within(card).getByRole("button", { name: "Skip" })).toHaveProperty("disabled", true);
  });
});

describe("Retry turn reads turns.retry (DX-52)", () => {
  it("does not retry on the Send affordance: without turns.retry the button says why", async () => {
    const items = [
      accepted(1),
      started(2),
      agent(ev("turn.cancelled", { requested_by: "USER", provider_stop: "CONFIRMED", quantbt_effect: "NONE_MODEL_TURN_ONLY" }, 3)),
      agent(ev("task.state_changed", { task_id: TID, from: "RUNNING", to: "STOPPED", reason_code: "USER_STOP" }, 4)),
    ];
    sessionRoute(items, snapshot({ event_cursor: 4, axes: { ...snapshot().axes, task: "STOPPED" }, available_actions: [affordance({ target_ref: AGENT_TRN })] }));
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    const card = document.querySelector("[data-recover='stopped']") as HTMLElement;
    const retry = within(card).getByRole("button", { name: "Retry turn" });
    expect(retry).toHaveProperty("disabled", true);
    expect(retry.closest("[data-action-id]")?.getAttribute("data-action-id")).toBe("absent");
    expect(document.getElementById(retry.getAttribute("aria-describedby") as string)?.textContent).toBe(`Retry turn · ${RETRY_ABSENT}`);
  });
});

describe("question card after the answer (B7, DX-49)", () => {
  it("disables answered options with an inline reason naming the choice, and omits a missing prompt", () => {
    const answered = { ...QUESTION, status: "ANSWERED", answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }] } as Interaction;
    render(<InteractionCard interaction={answered} affordance={null} onReply={async () => undefined} />);
    /* DX-49: the title once, no repeated prompt line. */
    expect(screen.getAllByText("Chon dieu can kiem truoc")).toHaveLength(1);
    for (const name of ["Gate timing", "Entry timing"]) {
      const option = screen.getByRole("radio", { name });
      expect(option).toHaveProperty("disabled", true);
      expect(document.getElementById(option.getAttribute("aria-describedby") as string)?.textContent).toBe("answered · Gate timing");
    }
  });

  it("says skipped for a skipped card", () => {
    render(<InteractionCard interaction={{ ...QUESTION, status: "SKIPPED" } as Interaction} affordance={null} onReply={async () => undefined} />);
    const option = screen.getByRole("radio", { name: "Gate timing" });
    expect(document.getElementById(option.getAttribute("aria-describedby") as string)?.textContent).toBe("skipped");
  });
});

describe("Activity controls and labels (DX-43, DX-44)", () => {
  it("draws Stop agent · Pause · Steer · Resume · Branch in one row with one reason line and lowercase rows", async () => {
    const items = [accepted(1), agent(ev("task.state_changed", { task_id: TID, from: null, to: "RUNNING", reason_code: null }, 2)), started(3)];
    sessionRoute(items, snapshot({ event_cursor: 3, axes: { ...snapshot().axes, task: "RUNNING" } }));
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const group = screen.getByRole("group", { name: "Agent controls" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Stop agent", "Pause", "Steer", "Resume", "Branch"]);
    // S12-P4A: Branch opens 06 (enabled, no reason). S12-P4B: Pause / Steer / Resume are tasks.control; with no row offered they share its typed reason.
    expect(within(group).getByRole("button", { name: "Branch" }).hasAttribute("disabled")).toBe(false);
    const ids = new Set(buttons.map((button) => button.getAttribute("aria-describedby")).filter((id) => id !== null));
    expect(ids.size).toBe(1);
    const line = document.getElementById([...ids][0] as string);
    expect(line?.textContent).toBe("Stop agent · agent idle · no task in this session yet · Pause · Steer · Resume · tasks.control not offered for this task");
    expect(line?.getAttribute("data-reason-kind")).toBe("PRECONDITION");
    expect(document.querySelectorAll(".an-controls [data-reason-detail]").length).toBeLessThanOrEqual(1);
    const list = document.querySelector("[data-activity-list]") as HTMLElement;
    const chips = [...list.querySelectorAll(".an-chip")].map((chip) => chip.textContent);
    expect(chips).toEqual(["answering", "fetching context"]);
    expect(list.querySelector(".an-chip")?.getAttribute("title")).toBe("task.state_changed · none → RUNNING");
    /* The header chip repeats the last row, lowercase. */
    expect(document.querySelector("[data-activity-chip]")?.textContent).toBe("fetching context");
  });
});

describe("Context tab (DX-46, F2-07, F2-08)", () => {
  it("shows the curated rows, keeps the manifest behind a disclosure, and opens the usage read from model", async () => {
    const usage = {
      schema_version: "ai_native.usage_summary.v1",
      session_id: SID,
      availability: "REPORTED",
      counters: { ordinary_input_tokens: 1200, cache_read_input_tokens: 0, cache_write_input_tokens: 0, input_total_tokens: 1200, output_tokens: 85 },
      tasks: [
        {
          task_id: TID,
          availability: "REPORTED",
          counters: { ordinary_input_tokens: 1200, cache_read_input_tokens: 0, cache_write_input_tokens: 0, input_total_tokens: 1200, output_tokens: 85 },
          attempts: [
            { attempt_id: ATT, turn_id: AGENT_TRN, availability: "REPORTED", final: true, receipts: 1, counters: { ordinary_input_tokens: 1200, cache_read_input_tokens: 0, cache_write_input_tokens: 0, input_total_tokens: 1200, output_tokens: 85 } },
          ],
        },
      ],
      as_of_utc_ms: 1,
    };
    const snap = snapshot({
      usage_summary: { availability: "REPORTED", input_total_tokens: 1200, output_tokens: 85 },
      context: {
        ...snapshot().context,
        manifest: { ...snapshot().context.manifest, data: { state: "STALE", ref: "crypto-binance-1m", digest: "sha256:aa", summary: "pinned ref changed upstream · pin it again to refresh" } },
        pinned_refs: [{ ref_kind: "DATASET", ref: "crypto-binance-1m" }],
      },
    });
    sessionRoute([], snap, (url) => (url.includes("/usage") ? json(200, usage, { ETag: "\"usage-1\"" }) : json(404, {})));
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const panel = document.querySelector("[data-context-panel]") as HTMLElement;
    const keys = [...panel.querySelectorAll(":scope > .an-kv .k")].map((key) => key.textContent);
    expect(keys).toEqual(["brief", "source", "data", "inputs", "run", "chips", "provider", "policy", "level"]);
    const data = [...panel.querySelectorAll(":scope > .an-kv")].find((row) => row.querySelector(".k")?.textContent === "data");
    expect(data?.querySelector(".v")?.getAttribute("data-state")).toBe("STALE");
    const manifest = panel.querySelector("[data-manifest]") as HTMLDetailsElement;
    expect(manifest.tagName).toBe("DETAILS");
    expect(manifest.open).toBe(false);
    expect(within(manifest).getAllByText(/STALE · pinned ref changed upstream/).length).toBe(1);
    /* F2-08: nothing is read until the model row opens. */
    expect(calls.some((call) => call.url.includes("/usage"))).toBe(false);
    const model = panel.querySelector("[data-usage]") as HTMLDetailsElement;
    expect(within(model).getByText("1200 in · 85 out · REPORTED")).toBeTruthy();
    await act(async () => {
      model.open = true;
      fireEvent(model, new Event("toggle"));
    });
    await waitFor(() => expect(calls.some((call) => call.url === `/api/v1/quantbt/ai-native/sessions/${SID}/usage`)).toBe(true));
    expect(await within(model).findByText("attempt 1 · receipts 1 · final · 1200 in · 85 out · REPORTED")).toBeTruthy();
  });
});

describe("chart toolbar reasons (DX-48)", () => {
  it("links each disabled toolbar control to a read-out reason and keeps the title", async () => {
    mockFetch((url) => (url.startsWith("/api/v1/research/datasets") ? json(200, CATALOG) : json(200, listPage([]))));
    renderAt("/research/quantbt/ai-native/start");
    await screen.findByText("crypto-binance-1m");
    const toolbar = document.querySelector("[data-chart-toolbar]") as HTMLElement;
    // S11-A1 (sweep): Indicators / Alphas open the `Indicators, helpers and alphas` dialog; Focus keeps its read-out reason.
    for (const name of ["Indicators", "Alphas"]) expect(within(toolbar).getByRole("button", { name })).toHaveProperty("disabled", false);
    /* S12-P4A (QF-01-15): Focus is removed on 01 (01 draws no chart); no always-disabled toolbar control remains. */
    expect(within(toolbar).queryByRole("button", { name: "Focus" })).toBeNull();
    for (const button of within(toolbar).getAllByRole("button")) {
      if (!(button as HTMLButtonElement).disabled) continue;
      expect(button.getAttribute("aria-describedby")).toBeTruthy();
    }
  });
});

describe("typography isolation (DX-41)", () => {
  it("gives .an-shell its own font-size and line-height", () => {
    const css = readFileSync(resolve(__dirname, "../aiNative.css"), "utf8");
    const block = css.slice(css.indexOf(".an-shell {"), css.indexOf("}", css.indexOf(".an-shell {")));
    expect(block).toMatch(/font-size:\s*13px/);
    expect(block).toMatch(/line-height:\s*1\.4/);
  });
});

describe("snapshot invalidation, mode, navigation keys (F2-04, F2-05, F2-06)", () => {
  it("reads the snapshot again on snapshot.invalidated, not on every event", async () => {
    expect([...SNAPSHOT_EVENTS]).toEqual(["snapshot.invalidated"]);
    vi.stubGlobal("EventSource", FakeEventSource);
    sessionRoute([]);
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const reads = () => calls.filter((call) => call.url.includes("/snapshot")).length;
    const first = reads();
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    await act(async () => {
      source.emit(agent(ev("task.state_changed", { task_id: TID, from: null, to: "RUNNING", reason_code: null }, 1)));
    });
    expect(reads()).toBe(first);
    await act(async () => {
      source.emit(ev("snapshot.invalidated", { snapshot_revision: 5, reason_code: "TASK_STATE_CHANGED" }, 2));
    });
    await waitFor(() => expect(reads()).toBe(first + 1));
  });

  it("restores Build from the snapshot and saves a switch through context.update { mode }", async () => {
    let mode: "ASK" | "BUILD" = "BUILD";
    mockFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (method === "PATCH") {
        mode = (JSON.parse(String(init?.body)) as { mode: "ASK" | "BUILD" }).mode;
        return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: snapshot().context.manifest, pinned_refs: [] });
      }
      if (url.includes("/snapshot")) return json(200, snapshot({ context: { ...snapshot().context, mode, revision: mode === "BUILD" ? 1 : 2 } }));
      if (url.includes("/activity")) return json(200, activityPage([]));
      return json(200, listPage([session()]));
    });
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(screen.getByRole("button", { name: "Build" }).getAttribute("aria-pressed")).toBe("true"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    });
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ expected_revision: 1, mode: "ASK" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Ask" }).getAttribute("aria-pressed")).toBe("true"));
  });

  it("resolves the keys the backend emits (ai_native_loop / ai_native_start / ai_native_session)", () => {
    expect(resolveNavigationTarget("ai_native_loop", null)).toBe(AI_NATIVE_ROOT);
    expect(resolveNavigationTarget("ai_native_start", null)).toBe(`${AI_NATIVE_ROOT}/start`);
    expect(resolveNavigationTarget("ai_native_session", SID)).toBe(`${AI_NATIVE_ROOT}/s/${SID}`);
    expect(resolveNavigationTarget("loop_map", null)).toBeNull();
  });
});
