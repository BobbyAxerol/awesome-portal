/**
 * W3A · chart controls on 03 Refine and 04 Verify (UI_FIXTURE lane: fetch stubs, jsdom; the real spec is
 * `qe-w3a-chart-controls.real-spec.ts`).
 *
 *  - QF-SH-25: the 04 legend hides / shows a layer (a presentation patch, nothing written) like 02 / 03 / 05 / 06, and a
 *    click on a bar sets the cursor the left Bar inspector reads (view state).
 *  - QF-SH-26: a brush on 03 and 04 (pointer or `range from / to this bar`) draws the band and becomes the composer's
 *    `@selected-range`; nothing is written until a message names the chip, then Send pins the RANGE ref first
 *    (context.update, the S12-A3I chip path), replacing an older range pin; `Clear selection` is view state.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { ContextRef, SessionSnapshot } from "../api/types";
import { refinePath, verifyPath } from "../routes";
import { pinPatch } from "../state/pinToSession";
import { VERIFY_TIMING } from "../state/verify";
import {
  affordance,
  ANCHOR,
  barsPage,
  DFT,
  HOUR,
  json,
  listPage,
  marketBinding,
  MKT,
  pathAFixture,
  previewList,
  r3ParityList,
  r3Snapshot,
  r3Sources,
  s5ReadyDetail,
  s5ReadyPlan,
  s5Snapshot,
  S5_PL,
  S5_XPT,
  session,
  SID,
  TID,
} from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];

const RECEIPT = {
  schema_version: "ai_native.turn_receipt.v1",
  replayed: false,
  turn: { turn_id: "trn_wwwwwwwwwwwwwwwwwwww", task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-w3a-00001", text: "x", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
  task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 2, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
  attempt: { attempt_id: "att_wwwwwwwwwwwwwwwwwwww", turn_id: "trn_wwwwwwwwwwwwwwwwwwww", ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
};
const ACTIVITY = { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 };
const NOT_READABLE = () => json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });

/** The session pins the market context (and, when given, more refs); context.update is offered. */
function withMarket<T extends SessionSnapshot>(snap: T, more: ContextRef[] = []): T {
  return {
    ...snap,
    context: { ...snap.context, pinned_refs: [...snap.context.pinned_refs, { ref_kind: "MARKET", ref: MKT }, ...more] },
    available_actions: [...snap.available_actions.filter((item) => item.action_id !== "context.update"), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })],
  };
}

function serve(snap: SessionSnapshot) {
  calls = [];
  const applied = pathAFixture("applied");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      if (url.endsWith("/context") && method === "PATCH") return json(200, { context_revision: 2, applied: true });
      if (url.endsWith("/messages") && method === "POST") return json(202, RECEIPT);
      if (url.includes("/snapshot")) return json(200, snap);
      if (url.includes("/activity")) return json(200, ACTIVITY);
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, barsPage());
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, marketBinding());
      /* 04 */
      if (url.startsWith(`${API}/experiments?`)) return json(200, { schema_version: "ai_native.experiment_list.v1", workspace_id: "ws1", items: [s5ReadyDetail().experiment], as_of_utc_ms: 1, complete: true, continuation: null, etag: "\"list\"" });
      if (url === `${API}/experiments/${S5_XPT}`) return json(200, s5ReadyDetail(), { ETag: s5ReadyDetail().etag });
      if (url === `${API}/plans/${S5_PL}`) return json(200, s5ReadyPlan());
      /* 03 */
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([applied.draft]));
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, url.includes("mode=REFACTOR_PARITY") ? r3ParityList([]) : previewList([], null, null));
      if (url.startsWith(`${API}/drafts/${DFT}/revisions/`)) {
        const id = decodeURIComponent(url.slice(`${API}/drafts/${DFT}/revisions/`.length));
        const doc = applied.revisions.find((item) => item.revision_id === id);
        return doc ? json(200, doc) : NOT_READABLE();
      }
      if (url.startsWith(`${API}/drafts/${DFT}`)) return json(200, applied.draft, { ETag: applied.draft.etag });
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session()]));
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "x", datasets: [] });
      return NOT_READABLE();
    }),
  );
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const of = (fragment: string, method: string) => calls.filter((call) => call.method === method && call.url.includes(fragment));
const writes = () => calls.filter((call) => call.method !== "GET");
const hit = (position: number) => document.querySelector(`[data-chart-pane="price"] [data-hit="${position}"]`) as Element;
const market = () => document.querySelector(`[data-legend-layer="market:${MKT}"]`) as HTMLElement;
const brush = (from: number, to: number) => {
  fireEvent.mouseDown(hit(from));
  fireEvent.mouseUp(hit(to));
};
const type = (text: string) => fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: text } });
const rangeOf = (from: number, to: number) => `range:${MKT}:${ANCHOR + from * HOUR}:${ANCHOR + (to + 1) * HOUR}`;

async function open(screenPath: string) {
  renderAt(screenPath);
  await waitFor(() => expect(market()).not.toBeNull());
}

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

describe("W3A · QF-SH-25 the 04 legend and Bar inspector", () => {
  it("hide then show the market layer on 04: a presentation patch on the screen, nothing written", async () => {
    serve(withMarket(s5Snapshot()));
    await open(verifyPath(SID));
    expect(document.querySelectorAll("[data-verify-chart] [data-candle]").length).toBeGreaterThan(0);
    fireEvent.click(within(market()).getByRole("button", { name: "hide" }));
    await waitFor(() => expect(market().className).toContain("hidden"));
    const show = within(market()).getByRole("button", { name: "show" });
    expect(show.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelectorAll("[data-verify-chart] [data-candle]").length).toBe(0);
    fireEvent.click(show);
    await waitFor(() => expect(market().className).not.toContain("hidden"));
    expect(writes()).toHaveLength(0);
  });

  it("a click on a bar sets the cursor the left Bar inspector reads (OHLC verbatim); clear cursor empties it; nothing is written", async () => {
    serve(withMarket(s5Snapshot()));
    await open(verifyPath(SID));
    fireEvent.mouseDown(hit(3));
    fireEvent.mouseUp(hit(3));
    const rail = await waitFor(() => {
      const rows = document.querySelector("[data-bar-inspector]");
      if (!rows) throw new Error("no left inspector rows");
      return rows as HTMLElement;
    });
    const bar = barsPage().bars[3]!;
    expect(rail.textContent).toContain(`${bar.open} / ${bar.high} / ${bar.low} / ${bar.close}`);
    fireEvent.click(screen.getByRole("button", { name: "clear cursor" }));
    await waitFor(() => expect(document.querySelector("[data-bar-inspector]")).toBeNull());
    expect(writes()).toHaveLength(0);
  });
});

describe("W3A · QF-SH-26 a brush on 03 and 04 becomes the @selected-range the composer pins on Send", () => {
  it.each([
    ["04 Verify", () => withMarket(s5Snapshot()), verifyPath(SID)],
    ["03 Refine", () => withMarket(r3Snapshot("NOT_CHECKED")), refinePath(SID)],
  ])("%s: the pointer brush draws the band and the chip; Send with @selected-range pins the RANGE first; Clear selection writes nothing", async (_name, snap, path) => {
    serve(snap());
    await open(path);
    expect(document.querySelector("[data-chart-selection]")).toBeNull();
    expect(screen.getByRole("button", { name: "@selected-range" }).getAttribute("data-chip-refs")).toBeNull();
    brush(2, 5);
    await waitFor(() => expect(document.querySelector("[data-chart-selection]")).not.toBeNull());
    expect(document.querySelector("[data-selected-range]")?.textContent).toContain("not pinned");
    const chip = screen.getByRole("button", { name: "@selected-range" });
    expect(chip.getAttribute("data-chip-refs")).toBe(`UI_SELECTION:${rangeOf(2, 5)}`);
    expect(writes()).toHaveLength(0);
    type("@selected-range what happens in these bars?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(of("/messages", "POST")).toHaveLength(1));
    expect(writes().map((call) => `${call.method} ${call.url.replace(API, "")}`)).toEqual([`PATCH /sessions/${SID}/context`, `POST /sessions/${SID}/messages`]);
    expect(of("/context", "PATCH")[0]!.body).toMatchObject({ pin: [{ ref_kind: "UI_SELECTION", ref: rangeOf(2, 5) }] });
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    await waitFor(() => expect(document.querySelector("[data-chart-selection]")).toBeNull());
    expect(writes()).toHaveLength(2);
  });

  it("04: range from / to this bar (keyboard buttons) brushes the same [start, end) range", async () => {
    serve(withMarket(s5Snapshot()));
    await open(verifyPath(SID));
    fireEvent.mouseDown(hit(1));
    fireEvent.mouseUp(hit(1));
    fireEvent.click(screen.getByRole("button", { name: "range from this bar" }));
    fireEvent.click(screen.getByRole("button", { name: "next bar" }));
    fireEvent.click(screen.getByRole("button", { name: "next bar" }));
    fireEvent.click(screen.getByRole("button", { name: "range to this bar" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "@selected-range" }).getAttribute("data-chip-refs")).toBe(`UI_SELECTION:${rangeOf(1, 3)}`));
    expect(writes()).toHaveLength(0);
  });

  it("03: a range the session pins on this binding is drawn as pinned; a new brush replaces it on Send (one range pin)", async () => {
    const old = { ref_kind: "UI_SELECTION" as const, ref: rangeOf(0, 1) };
    serve(withMarket(r3Snapshot("NOT_CHECKED"), [old]));
    await open(refinePath(SID));
    await waitFor(() => expect(document.querySelector("[data-selected-range]")?.textContent).toContain("pinned"));
    expect(document.querySelector("[data-chart-selection]")).not.toBeNull();
    brush(4, 6);
    await waitFor(() => expect(document.querySelector("[data-selected-range]")?.textContent).toContain("not pinned"));
    type("@selected-range and here?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(of("/messages", "POST")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toMatchObject({ pin: [{ ref_kind: "UI_SELECTION", ref: rangeOf(4, 6) }], unpin: [old] });
  });
});

describe("W3A · the range pin rule (pinToSession.ts)", () => {
  it("a new RANGE ref replaces the pinned range; another UI_SELECTION and a range already pinned are left alone", () => {
    const old = { ref_kind: "UI_SELECTION" as const, ref: rangeOf(0, 1) };
    const other = { ref_kind: "UI_SELECTION" as const, ref: "pick:dataset" };
    const next = { ref_kind: "UI_SELECTION" as const, ref: rangeOf(2, 3) };
    expect(pinPatch([old, other], [next])).toEqual({ pin: [next], unpin: [old] });
    expect(pinPatch([old, other], [old])).toBeNull();
    expect(pinPatch([other], [next])).toEqual({ pin: [next], unpin: [] });
  });
});
