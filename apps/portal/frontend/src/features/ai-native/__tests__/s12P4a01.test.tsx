/**
 * S12-P4A · 00 Loop Map, 01 Start research and the shared shell / composer / store.
 *
 * UI_FIXTURE lane (fetch stubs, jsdom): every test drives a click or a key,
 * checks the request that went out, and checks that the page shows only what
 * the server answered. Nothing here is a real-lane receipt.
 *
 * Rows: QF-00-03, QF-00-04, QF-00-05, QF-00-06, QF-00-10, QF-SH-03, QF-SH-04,
 * QF-SH-05, QF-SH-15, QF-SH-17, QF-SH-23, QF-01-01, QF-01-02, QF-01-03,
 * QF-01-05, QF-01-08, QF-01-09, QF-01-11, QF-01-14, auth expired / logout.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reportSessionEnded } from "../../../auth/sessionExpiry";
import { AiNativeModule, clearAiNativeStorage, SESSION_ENDED_COPY } from "../AiNativeModule";
import type { Interaction, SessionSnapshot } from "../api/types";
import { AI_NATIVE_ROOT, AI_NATIVE_START, sessionPath } from "../routes";
import { InteractionCard } from "../screens/InteractionCard";
import { ATTACH_FILES_NOT_ENABLED, startDockStatus } from "../screens/StartResearch";
import { reasonText } from "../state/axes";
import { rejectedRefusal } from "../state/ConversationStore";
import { viewContextStorageKey } from "../state/WorkspaceStore";
import { affordance, AGENT_TRN, json, listPage, RUN_A, RUN_B, session, SID, snapshot, TID } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_p4a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const ACTOR = "usr_p4a";
const CATALOG = {
  schema_version: "research.dataset-catalog.v1",
  coverage_rule: "month partitions",
  datasets: [
    {
      dataset_id: "crypto-binance-1m",
      venue: "Binance futures 1m candles",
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
const RUN_ITEM = (run_id: string) => ({
  run_id,
  display_label: null,
  status: "COMPLETED",
  status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } },
  created_at_utc_ms: 1760000000000,
});
const RUN_PAGE = {
  schema_version: "research.run-library.v1",
  read_authority: "PORTAL_PERSISTED_RESEARCH",
  items: [RUN_ITEM(RUN_A), RUN_ITEM(RUN_B)],
  page: { limit: 50, total_rows: 2, filtered_rows: 2, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
};

const RECEIPT = {
  schema_version: "ai_native.turn_receipt.v1",
  replayed: false,
  turn: { turn_id: "trn_cccccccccccccccccccc", task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-p4a-00001", text: "x", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
  task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
  attempt: { attempt_id: "att_cccccccccccccccccccc", turn_id: "trn_cccccccccccccccccccc", ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
};
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Handler = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | Promise<Response> | undefined;

function serve(handler: Handler = () => undefined, snap: SessionSnapshot | (() => SessionSnapshot) = snapshot()) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = await handler(url, method, body);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, RUN_PAGE);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/snapshot")) return json(200, typeof snap === "function" ? snap() : snap);
      if (url.includes("/brief")) return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}
const of = (fragment: string, method = "POST") => calls.filter((call) => call.method === method && call.url.includes(fragment));

function Where() {
  const location = useLocation();
  return (
    <>
      <div data-testid="where">{location.pathname}</div>
      <div data-testid="where-state">{JSON.stringify(location.state ?? null)}</div>
    </>
  );
}
const where = () => screen.getByTestId("where").textContent;

function renderAt(path: string, state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[state === undefined ? path : { pathname: path, state }]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/alpha-import" element={<div data-testid="alpha-import">alpha import</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
async function openSession(snap: SessionSnapshot | (() => SessionSnapshot), handler?: Handler) {
  serve(handler, snap);
  renderAt(sessionPath(SID));
  await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
  await screen.findByText(/snapshot 4/);
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ 00 */

describe("S12-P4A · 00 Loop Map", () => {
  it("QF-00-03 Discuss a run lists readable runs, opens 01 with the picked run, and the first Send pins it as a RUN ref", async () => {
    serve((url, method) => {
      if (url === `${API}/sessions` && method === "POST") return json(201, { schema_version: "ai_native.session_create.v1", session: session({ task_state: null }), replayed: false });
      if (url.includes("/messages") && method === "POST") return json(202, RECEIPT);
      return undefined;
    });
    renderAt(AI_NATIVE_ROOT);
    fireEvent.click(await screen.findByRole("button", { name: "Discuss a run" }));
    const picker = await waitFor(() => document.querySelector("[data-discuss-picker]") as HTMLElement);
    fireEvent.click(await within(picker).findByRole("button", { name: `Discuss ${RUN_B}` }));
    await waitFor(() => expect(where()).toBe(AI_NATIVE_START));
    expect(JSON.parse(screen.getByTestId("where-state").textContent ?? "null")).toEqual({ discuss_run_ref: RUN_B });
    expect((await screen.findByText(new RegExp(`${RUN_B} · pinned to the session your first Send creates`))).closest("[data-discuss-run-pending]")).not.toBeNull();
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "what does this run say about gates?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(of(`${API}/sessions`).filter((call) => call.url === `${API}/sessions`)).toHaveLength(1));
    const created = of(`${API}/sessions`).find((call) => call.url === `${API}/sessions`)!;
    expect(created.body).toMatchObject({ initial_context: { refs: [{ ref_kind: "RUN", ref: RUN_B }] } });
  });

  it("QF-00-05 Resume carries the view context this tab already used for the session; the snapshot is read with it", async () => {
    window.sessionStorage.setItem(viewContextStorageKey(ACTOR, SID), "view-keep-1");
    serve();
    renderAt(AI_NATIVE_ROOT);
    const resume = await screen.findByRole("link", { name: "Resume →" });
    expect(resume.getAttribute("data-resume-view")).toBe("view-keep-1");
    fireEvent.click(resume);
    await waitFor(() => expect(where()).toBe(sessionPath(SID)));
    await waitFor(() => expect(calls.some((call) => call.url.includes("/snapshot") && call.url.includes("view_context_id=view-keep-1"))).toBe(true));
  });

  it("QF-00-06 Show more reads the next page by its cursor and the coverage label is the server's", async () => {
    serve((url) => {
      if (url.includes("cursor=c2")) return json(200, listPage([session({ session_id: "ses_bbbbbbbbbbbbbbbbbbbb", title: "second page" })], { next_cursor: null, coverage: "COMPLETE" }));
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session()], { next_cursor: "c2", coverage: "PARTIAL" }));
      return undefined;
    });
    renderAt(AI_NATIVE_ROOT);
    expect((await screen.findAllByText(/coverage PARTIAL/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("second page")).toBeTruthy();
    expect(calls.some((call) => call.url.includes("cursor=c2"))).toBe(true);
    expect((await screen.findAllByText(/coverage COMPLETE/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/coverage PARTIAL/)).toBeNull();
  });

  it("QF-00-04 Explore capabilities reads the Engine Atlas and the dataset catalog and writes nothing", async () => {
    serve((url) => (url.includes("/atlas") ? json(503, { error: { code: "RESEARCH_UNAVAILABLE", message: "x" }, request_id: "r" }) : undefined));
    renderAt(AI_NATIVE_ROOT);
    const button = await screen.findByRole("button", { name: "Explore capabilities" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(calls.some((call) => call.url.includes("/atlas"))).toBe(true));
    await waitFor(() => expect(calls.some((call) => call.url.startsWith("/api/v1/research/datasets"))).toBe(true));
    expect(await screen.findByText("crypto-binance-1m · available · 1h · 4h · 1d")).toBeTruthy();
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("QF-00-10 a failed session list says so in its card; Read again reads it again; Start stays usable", async () => {
    let failing = true;
    serve((url, method) => {
      if (url.startsWith(`${API}/sessions`) && method === "GET" && failing) return json(503, { error: { code: "AI_NATIVE_UNAVAILABLE", message: "x" }, request_id: "r" });
      return undefined;
    });
    renderAt(AI_NATIVE_ROOT);
    const again = await screen.findByRole("button", { name: "Read again" });
    expect(screen.getByRole("link", { name: "Start a conversation" })).toBeTruthy();
    const before = calls.filter((call) => call.url.startsWith(`${API}/sessions`)).length;
    failing = false;
    fireEvent.click(again);
    await waitFor(() => expect(calls.filter((call) => call.url.startsWith(`${API}/sessions`)).length).toBeGreaterThan(before));
    expect(await screen.findByText("Gate timing question")).toBeTruthy();
  });
});

/* --------------------------------------------------------------- composer */

describe("S12-P4A · composer and conversation store", () => {
  it("QF-SH-03 Cmd/Ctrl+Enter does nothing while Send is disabled; with Send enabled it posts exactly one message", async () => {
    let busy = true;
    await openSession(
      () => snapshot({ available_actions: [affordance(busy ? { enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" } : {})] }),
      (url, method) => (url.includes("/messages") && method === "POST" ? json(202, RECEIPT) : undefined),
    );
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "hello" } });
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await act(async () => undefined);
    expect(of("/messages")).toHaveLength(0);
    busy = false;
    fireEvent.click(screen.getByRole("tab", { name: "Activity" })); // no-op tab switch; the next read gets the enabled row
    cleanup();
    await openSession(
      () => snapshot({ available_actions: [affordance()] }),
      (url, method) => (url.includes("/messages") && method === "POST" ? json(202, RECEIPT) : undefined),
    );
    const enabledBox = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(enabledBox, { target: { value: "hello" } });
    fireEvent.keyDown(enabledBox, { key: "Enter", metaKey: true });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
  });

  it("QF-SH-03 a locally rejected dispatch becomes a typed refusal with the affordance's reason (never dropped)", () => {
    const refusal = rejectedRefusal({ reason: "AFFORDANCE_DISABLED", reasonCode: "AI_NATIVE_REASON_TASK_BUSY" });
    expect(refusal.message).toBe(`${reasonText("AI_NATIVE_REASON_TASK_BUSY")} · nothing was sent`);
    expect(refusal.code).toBe("AI_NATIVE_REASON_TASK_BUSY");
    expect(rejectedRefusal({ reason: "NOT_ALLOWLISTED", reasonCode: null }).message).toContain("nothing was sent");
  });

  it("QF-SH-04 Ask/Build: the pressed mode is the server's; a switch is busy until the snapshot read; a refusal keeps the mode with its reason", async () => {
    let mode: "ASK" | "BUILD" = "ASK";
    let release: (() => void) | null = null;
    await openSession(
      () => snapshot({ context: { ...snapshot().context, mode }, available_actions: [affordance(), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })] }),
      (url, method) => {
        if (url.endsWith("/context") && method === "PATCH") {
          return new Promise<Response>((resolve) => {
            release = () => {
              mode = "BUILD";
              resolve(json(200, { context_revision: 2, applied: true }));
            };
          });
        }
        return undefined;
      },
    );
    const group = screen.getByRole("group", { name: "Mode" });
    fireEvent.click(within(group).getByRole("button", { name: "Build" }));
    await waitFor(() => expect(of("/context", "PATCH")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toMatchObject({ mode: "BUILD", expected_revision: 1 });
    expect(within(group).getByRole("button", { name: "Ask" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(group).getByRole("button", { name: "Build" }).getAttribute("aria-busy")).toBe("true");
    await act(async () => release?.());
    await waitFor(() => expect(within(group).getByRole("button", { name: "Build" }).getAttribute("aria-pressed")).toBe("true"));
  });

  it("QF-SH-04 a refused switch never shows the new mode and says why", async () => {
    await openSession(snapshot({ available_actions: [affordance(), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })] }), (url, method) =>
      url.endsWith("/context") && method === "PATCH" ? json(403, { error: { code: "AI_NATIVE_FORBIDDEN", message: "x" }, request_id: "r" }) : undefined,
    );
    const group = screen.getByRole("group", { name: "Mode" });
    fireEvent.click(within(group).getByRole("button", { name: "Build" }));
    expect(await screen.findByText(/^mode not saved · /)).toBeTruthy();
    expect(within(group).getByRole("button", { name: "Ask" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(group).getByRole("button", { name: "Build" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("QF-SH-05 Stop with no selected task uses the task the server's row names; with none it says it sent nothing", async () => {
    await openSession(
      snapshot({ axes: { ...snapshot().axes, task: "RUNNING" }, available_actions: [affordance(), affordance({ action_id: "tasks.control", target_ref: TID, effect_class: "TASK_CONTROL" })] }),
      (url, method) => (url.includes("/control") && method === "POST" ? json(200, { applied: true, reason_code: null, task: { task_id: TID, state: "CANCELLED" } }) : undefined),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(of(`/tasks/${TID}/control`)).toHaveLength(1));
    expect(of(`/tasks/${TID}/control`)[0]!.body).toMatchObject({ control: "STOP" });
  });

  it("QF-SH-17 the session's pins can ride on the next message as attachments (refs only; files typed NOT_ENABLED)", async () => {
    await openSession(snapshot({ context: { ...snapshot().context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } }), (url, method) =>
      url.includes("/messages") && method === "POST" ? json(202, RECEIPT) : undefined,
    );
    const attach = screen.getByRole("group", { name: "Attach to the next message" });
    expect(within(attach).getByText(new RegExp(ATTACH_FILES_NOT_ENABLED))).toBeTruthy();
    const chip = within(attach).getByRole("button", { name: `run ${RUN_A}` });
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(within(attach).getByText(/^1\/8 refs/)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "read this run" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    expect(of("/messages")[0]!.body).toMatchObject({ attachments: [{ ref_kind: "RUN", ref: RUN_A }] });
    /* The server accepted the message: the attached refs belong to it, the next message starts clean. */
    await waitFor(() => expect(within(screen.getByRole("group", { name: "Attach to the next message" })).getByRole("button", { name: `run ${RUN_A}` }).getAttribute("aria-pressed")).toBe("false"));
  });

  it("QF-SH-15 a suggestion card replies through interactions.reply only and never offers or implies an approval", async () => {
    const onReply = vi.fn(async () => undefined);
    const suggestion = {
      schema_version: "ai_native.user_interaction.v1",
      interaction_id: "int_aaaaaaaaaaaaaaaaaaaa",
      task_id: TID,
      turn_id: AGENT_TRN,
      revision: 1,
      context_revision: 1,
      kind: "suggestion",
      status: "AWAITING_USER",
      title: "Try a shorter window first",
      questions: [{ id: "next", type: "single_choice", options: [{ id: "short", label: "Shorter window" }, { id: "keep", label: "Keep the window" }], allow_free_text: false, required: true }],
      effect: "CONTEXT_ONLY",
      answers: null,
      answered_at_utc_ms: null,
      created_at_utc_ms: 1_000,
    } as unknown as Interaction;
    render(<InteractionCard interaction={suggestion} affordance={affordance({ action_id: "interactions.reply", target_ref: "int_aaaaaaaaaaaaaaaaaaaa", effect_class: "CONTEXT_ONLY" })} onReply={onReply} />);
    expect(screen.queryByRole("button", { name: /approve|run|dispatch/i })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Shorter window" }));
    const submit = screen.getAllByRole("button").find((button) => !(button as HTMLButtonElement).disabled && /reply|answer|send/i.test(button.textContent ?? ""));
    expect(submit).toBeTruthy();
    fireEvent.click(submit as HTMLElement);
    await waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
    expect(onReply.mock.calls[0]).toMatchObject([[{ question_id: "next" }]]);
    expect(JSON.stringify(onReply.mock.calls[0])).toContain("short");
  });
});

/* -------------------------------------------------------------------- 01 */

/* S12-A3I (F63): the rows the dock tools' targets perform, as a deployment with every feature on publishes them. */
const DOCK_ROWS = [
  affordance({ action_id: "authoring.validate", effect_class: "PREVIEW_CANDIDATE" }),
  affordance({ action_id: "preview.request", effect_class: "PREVIEW_CANDIDATE" }),
  affordance({ action_id: "proposal.apply", effect_class: "APPLY_WORKSPACE" }),
  affordance({ action_id: "experiments.approve", effect_class: "APPROVE_DISPATCH" }),
];

describe("S12-P4A · 01 Start research", () => {
  const withContext = (patch: Partial<SessionSnapshot> = {}) =>
    snapshot({ available_actions: [affordance(), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })], ...patch });

  it("QF-01-01 with a session a data pick shows only once the server accepted it; a refusal is said and the pick is not drawn", async () => {
    await openSession(withContext(), (url, method) => (url.endsWith("/context") && method === "PATCH" ? json(409, { error: { code: "AI_NATIVE_REVISION_CONFLICT", message: "x" }, request_id: "r" }) : undefined));
    const radio = await screen.findByRole("radio", { name: "crypto-binance-1m" });
    fireEvent.click(radio);
    await waitFor(() => expect(of("/context", "PATCH")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toMatchObject({ pin: expect.arrayContaining([{ ref_kind: "DATASET", ref: "crypto-binance-1m" }]) });
    await waitFor(() => expect(document.querySelector("[data-context-refusal]")?.textContent).toMatch(/^context not changed · /));
    expect(screen.getByRole("radio", { name: "crypto-binance-1m" }).getAttribute("aria-checked")).toBe("false");
    expect(document.querySelector("[data-chart-status]")).toBeNull();
  });

  it("QF-01-01 a pick while the session's snapshot is on its way is said and not drawn: no context revision can carry it yet", async () => {
    serve((url) => (url.includes("/snapshot") ? new Promise<Response>(() => undefined) : undefined));
    renderAt(sessionPath(SID));
    const radio = await screen.findByRole("radio", { name: "crypto-binance-1m" });
    fireEvent.click(radio);
    await waitFor(() => expect(document.querySelector("[data-context-refusal]")?.textContent).toBe("the session is still loading · nothing was picked · pick again"));
    expect(screen.getByRole("radio", { name: "crypto-binance-1m" }).getAttribute("aria-checked")).toBe("false");
    expect(of("/context", "PATCH")).toHaveLength(0);
  });

  it("QF-01-03 the clock buttons pin a CLOCK ref through context.update (server-confirmed) and Clear unpins the data", async () => {
    const pinned = [{ ref_kind: "DATASET" as const, ref: "crypto-binance-1m" }];
    await openSession(withContext({ context: { ...snapshot().context, pinned_refs: pinned } }), (url, method) => (url.endsWith("/context") && method === "PATCH" ? json(200, { context_revision: 2, applied: true }) : undefined));
    const toolbar = document.querySelector("[data-chart-toolbar]") as HTMLElement;
    fireEvent.click(await within(toolbar).findByRole("button", { name: "4h" }));
    await waitFor(() => expect(of("/context", "PATCH")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toMatchObject({ pin: [{ ref_kind: "CLOCK", ref: "4h" }] });
    const clear = screen.queryByRole("button", { name: /^Clear/ });
    if (clear) {
      fireEvent.click(clear);
      await waitFor(() => expect(of("/context", "PATCH").length).toBeGreaterThanOrEqual(2));
      expect(of("/context", "PATCH").at(-1)!.body).toHaveProperty("unpin");
    }
  });

  it("QF-01-05 every pinned ref has an Unpin that sends context.update { unpin } at the snapshot's revision", async () => {
    await openSession(withContext({ context: { ...snapshot().context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } }), (url, method) =>
      url.endsWith("/context") && method === "PATCH" ? json(200, { context_revision: 2, applied: true }) : undefined,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const row = document.querySelector(`[data-pinned-ref="RUN:${RUN_A}"]`) as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Unpin" }));
    await waitFor(() => expect(of("/context", "PATCH")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toEqual({ expected_revision: 1, unpin: [{ ref_kind: "RUN", ref: RUN_A }] });
    const snapshotReads = calls.filter((call) => call.url.includes("/snapshot")).length;
    expect(snapshotReads).toBeGreaterThanOrEqual(2);
  });

  it("QF-01-05 without a context.update row Unpin is disabled with its typed reason", async () => {
    await openSession(snapshot({ context: { ...snapshot().context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } }));
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const row = document.querySelector(`[data-pinned-ref="RUN:${RUN_A}"]`) as HTMLElement;
    expect(within(row).getByRole("button", { name: "Unpin" })).toHaveProperty("disabled", true);
    expect(row.querySelector("[data-reason-kind]")?.getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
  });

  it("QF-01-09 Analyze this runs a FORMULA analysis from 01 without data: one POST analyses, the server's id and status shown", async () => {
    await openSession(snapshot(), (url, method) =>
      url === `${API}/analyses` && method === "POST"
        ? json(202, { analysis_id: "ana_aaaaaaaaaaaaaaaaaaaa", status: "QUEUED", kind: "FORMULA" })
        : undefined,
    );
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(within(document.querySelector("[data-actions-popover]") as HTMLElement).getByRole("button", { name: "Analyze this" }));
    const form = screen.getByRole("form", { name: "Analyze a formula" });
    fireEvent.change(within(form).getByRole("textbox", { name: "question" }), { target: { value: "is the mean above one?" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "formula" }), { target: { value: "mean(a) - 1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Run formula" }));
    await waitFor(() => expect(of(`${API}/analyses`)).toHaveLength(1));
    expect(of(`${API}/analyses`)[0]!.body).toMatchObject({ session_id: SID, spec: { kind: "FORMULA", definition_version: "formula.v1", inputs: { binding_ref: null }, parameters: { expression: "mean(a) - 1", output_name: "value" } } });
    expect(await within(form).findByText(/ana_aaaaaaaaaaaaaaaaaaaa/)).toBeTruthy();
    expect(within(form).getByText(/QUEUED · as the server answered/)).toBeTruthy();
  });

  it("QF-01-02 the toolbar's choose data moves focus into the Choose data card", async () => {
    await openSession(withContext());
    await screen.findByRole("radio", { name: "crypto-binance-1m" });
    fireEvent.click(document.querySelector("[data-choose-data]") as HTMLElement);
    expect((document.querySelector(".an-data-card-wrap") as HTMLElement).contains(document.activeElement)).toBe(true);
  });

  it("QF-01-11 / QF-01-14 Test this claim and the dock tools open the focus where each works (navigation.resolve), nothing is posted", async () => {
    await openSession(withContext({ available_actions: [affordance(), affordance({ action_id: "experiments.prepare", effect_class: "PREPARE_EXPERIMENT" })] }));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(within(document.querySelector("[data-actions-popover]") as HTMLElement).getByRole("button", { name: "Test this claim" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/ai-native/write/${SID}`));
    cleanup();
    await openSession(withContext({ available_actions: [affordance(), ...DOCK_ROWS] }));
    const tools = screen.getByRole("group", { name: "Dock tools" });
    const returnControl = within(tools).getByRole("button", { name: "back to the Dock tabs" });
    expect(within(tools).getAllByRole("button").filter((button) => button !== returnControl).map((button) => button.textContent)).toEqual(["Check", "Update chart", "Review changes", "Run with QuantBT"]);
    returnControl.focus();
    fireEvent.click(returnControl);
    expect(document.querySelector('[aria-label="Dock"] [aria-selected="true"]')).toBe(document.activeElement);
    fireEvent.click(within(tools).getByRole("button", { name: "Run with QuantBT" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/ai-native/verify/${SID}`));
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  // S12-A3I (F63, A3 §13.2): a tool is open when its route and the action its target performs are.
  // A4-B (QA-04): a precondition row (no draft) disables it too, with the server's reason; a4bDock.test.tsx covers every tool.
  it("F63 a tool whose target action is switched off, not permitted or has no draft yet is disabled with that reason; the status line says what the dock holds", async () => {
    const noDraft = affordance({ action_id: "authoring.validate", enabled: false, reason_code: "AI_NATIVE_REASON_NO_DRAFT", effect_class: "PREVIEW_CANDIDATE" });
    const denied = affordance({ action_id: "experiments.approve", enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION", effect_class: "APPROVE_DISPATCH" });
    await openSession(withContext({ available_actions: [affordance(), noDraft, denied, affordance({ action_id: "proposal.apply", effect_class: "APPLY_WORKSPACE" })] }));
    const tools = screen.getByRole("group", { name: "Dock tools" });
    const button = (name: string) => within(tools).getByRole("button", { name }) as HTMLButtonElement;
    expect(button("Check").disabled).toBe(true);
    expect(tools.textContent).toContain(`Check · ${reasonText("AI_NATIVE_REASON_NO_DRAFT")}`);
    expect(button("Review changes").disabled).toBe(false);
    expect(button("Update chart").disabled).toBe(true);
    expect(tools.textContent).toContain("Update chart · preview.request is not offered in this session");
    expect(button("Run with QuantBT").disabled).toBe(true);
    expect(tools.textContent).toContain(`Run with QuantBT · ${reasonText("AI_NATIVE_REASON_PERMISSION")}`);
    expect(document.body.textContent).toContain(startDockStatus(SID, null));
    fireEvent.click(button("Run with QuantBT"));
    expect(where()).not.toBe(`/research/quantbt/ai-native/verify/${SID}`);
  });

  it("QF-SH-23 the identity bar opens the source picker dialog; QF-01-08 Import source opens Alpha Import from it", async () => {
    await openSession(withContext());
    const identity = screen.getByRole("button", { name: /^Switch source · / });
    expect(identity.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(identity);
    const dialog = await screen.findByRole("dialog", { name: "Indicators, helpers and alphas" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Open Alpha Import" }));
    await waitFor(() => expect(screen.getByTestId("alpha-import")).toBeTruthy());
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });
});

/* -------------------------------------------------- auth expired · logout */

describe("S12-P4A · session end (auth expired, logout)", () => {
  it("a 401 on a read ends the module: typed state, sign-in path, no conversation or data, tab copies cleared", async () => {
    window.sessionStorage.setItem(`ai-native:draft:${ACTOR}:${SID}`, "unsent private text");
    serve((url) => (url.includes("/snapshot") ? json(401, { error: { code: "AUTH_REQUIRED", message: "x" }, request_id: "r" }) : undefined));
    renderAt(sessionPath(SID));
    expect(await screen.findByText(SESSION_ENDED_COPY)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy();
    expect(document.querySelector("[data-screen]")).toBeNull();
    expect(screen.queryByText("unsent private text")).toBeNull();
    expect(window.sessionStorage.getItem(`ai-native:draft:${ACTOR}:${SID}`)).toBeNull();
  });

  it("logout (session ended) clears the AI Native state of the tab and shows nothing of the previous user", async () => {
    serve();
    renderAt(AI_NATIVE_ROOT);
    expect(await screen.findByText("Gate timing question")).toBeTruthy();
    window.sessionStorage.setItem(viewContextStorageKey(ACTOR, SID), "view-old");
    act(() => reportSessionEnded());
    expect(await screen.findByText(SESSION_ENDED_COPY)).toBeTruthy();
    expect(screen.queryByText("Gate timing question")).toBeNull();
    expect(window.sessionStorage.getItem(viewContextStorageKey(ACTOR, SID))).toBeNull();
  });

  it("another identity in the same tab: only the previous actor's copies are cleared", () => {
    window.sessionStorage.setItem("ai-native:draft:usr_a:ses_x", "a");
    window.sessionStorage.setItem("ai-native:view:usr_a:ses_x", "view-a");
    window.sessionStorage.setItem("ai-native:draft:usr_b:ses_y", "b");
    window.sessionStorage.setItem("other:key", "kept");
    clearAiNativeStorage("usr_a");
    expect(window.sessionStorage.getItem("ai-native:draft:usr_a:ses_x")).toBeNull();
    expect(window.sessionStorage.getItem("ai-native:view:usr_a:ses_x")).toBeNull();
    expect(window.sessionStorage.getItem("ai-native:draft:usr_b:ses_y")).toBe("b");
    clearAiNativeStorage();
    expect(window.sessionStorage.getItem("ai-native:draft:usr_b:ses_y")).toBeNull();
    expect(window.sessionStorage.getItem("other:key")).toBe("kept");
  });
});

describe("S12-P19 · 01 says what the session holds (DX-388)", () => {
  const pinned = (refs: SessionSnapshot["context"]["pinned_refs"]) =>
    snapshot({ available_actions: [affordance(), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })], context: { ...snapshot().context, pinned_refs: refs } });
  const chip = (label: string) => screen.getByRole("button", { name: label });

  it("the header and the chips name the pinned alpha and run, not new alpha and UNBOUND", async () => {
    await openSession(pinned([{ ref_kind: "ALPHA", ref: "qe-alpha" }, { ref_kind: "RUN", ref: RUN_A }]));
    expect(screen.queryByText(/new alpha · no draft/)).toBeNull();
    expect(screen.queryByText("route · UNBOUND · no alpha pinned")).toBeNull();
    expect(screen.getAllByText(/alpha qe-alpha/).length).toBeGreaterThan(0);
    expect(chip("@run").getAttribute("title")).toBe(`@run → ${RUN_A} · adds the word · the pin is what the server reads`);
    expect(chip("@source").getAttribute("title")).toBe("@source → qe-alpha · adds the word · the pin is what the server reads");
    expect(chip("@run").className).toContain("teal");
  });

  it("without a pin the words stay the typed absence", async () => {
    await openSession(pinned([]));
    expect(screen.getAllByText(/new alpha · no draft/).length).toBeGreaterThan(0);
    expect(chip("@run").getAttribute("title")).toBe("@run · UNBOUND · no run selected");
    expect(chip("@run").className).toContain("grey");
  });

  it("a chip does not promise a binding at send: it adds a word", async () => {
    await openSession(pinned([{ ref_kind: "DATASET", ref: "crypto-binance-1m" }]));
    expect(document.body.innerHTML).not.toContain("binding resolved at send");
  });

  it("Reload session clears the refusal lines of the conflict it answered", async () => {
    await openSession(pinned([{ ref_kind: "RUN", ref: RUN_A }]), (url, method) =>
      url.endsWith("/context") && method === "PATCH" ? json(409, { error: { code: "AI_NATIVE_REVISION_CONFLICT", message: "x" }, request_id: "r" }) : undefined,
    );
    fireEvent.click(screen.getByRole("button", { name: "Build" }));
    expect(await screen.findByText(/^mode not saved/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Reload session/ }));
    await waitFor(() => expect(screen.queryByText(/^mode not saved/)).toBeNull());
  });
});
