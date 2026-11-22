/**
 * S12-A3I · QF-SH-16 (composer chips resolve refs via context.update on Send) and QF-01-05 (generic Pin to session / Unpin),
 * reopened from DX-400. UI_FIXTURE lane (fetch stubs, jsdom): each test clicks, checks the requests in order and what the page
 * shows; nothing here is a real-lane receipt (the real spec is `qe-a3i-pins-chips.real-spec.ts`).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { SessionSnapshot } from "../api/types";
import { nextPath, sessionPath } from "../routes";
import { chipPinPlan, mentions, pinCandidates, pinPatch } from "../state/pinToSession";
import { affordance, DFT, json, listPage, RUN_A, RUN_B, s7aCompactions, s7aDraft, s7aLineage, s7aSnapshot, s7Profile, S7A1_DFT, S7_PROFILE_REVISION, session, SID, snapshot, TID } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Handler = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;

const RECEIPT = {
  schema_version: "ai_native.turn_receipt.v1",
  replayed: false,
  turn: { turn_id: "trn_cccccccccccccccccccc", task_id: TID, session_id: SID, role: "USER", client_message_id: "cm-a3i-00001", text: "x", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
  task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 2, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "BUILD", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
  attempt: { attempt_id: "att_cccccccccccccccccccc", turn_id: "trn_cccccccccccccccccccc", ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
};
const ACTIVITY = { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 };
const NOT_READABLE = () => json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });

function serve(snap: SessionSnapshot, handler: Handler = () => undefined) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = handler(url, method, body);
      if (answer) return answer;
      if (url.endsWith("/context") && method === "PATCH") return json(200, { context_revision: 2, applied: true });
      if (url.endsWith("/messages") && method === "POST") return json(202, RECEIPT);
      if (url.includes("/activity")) return json(200, ACTIVITY);
      if (url.includes("/snapshot")) return json(200, snap);
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "x", datasets: [] });
      if (url.includes("/lineage")) return json(200, s7aLineage());
      if (url.includes("/profiles/")) return json(200, { ...s7Profile(), profile_revision: S7_PROFILE_REVISION });
      if (url.includes("/compactions")) return json(200, s7aCompactions());
      if (url.startsWith(`${API}/drafts/`) && url.includes("/previews")) return json(200, { items: [], current_preview_id: null, running_preview_id: null });
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}`) && method === "GET" && !url.includes("/revisions")) return json(200, s7aDraft());
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session()]));
      return NOT_READABLE();
    }),
  );
}
const of = (fragment: string, method: string) => calls.filter((call) => call.method === method && call.url.includes(fragment));
const writes = () => calls.filter((call) => call.method !== "GET");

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

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ---------------------------------------------------------------- pure */

describe("S12-A3I · the pin rules (pinToSession.ts)", () => {
  it("a chip is a whole word; a pinned ref writes nothing; a one-of kind replaces its pin; an additive kind does not", () => {
    expect(mentions("compare @run with the plan", "@run")).toBe(true);
    expect(mentions("@run.", "@run")).toBe(true);
    expect(mentions("@running now", "@run")).toBe(false);
    expect(mentions("me@run", "@run")).toBe(false);
    const pins = [{ ref_kind: "RUN" as const, ref: RUN_B }, { ref_kind: "ALPHA" as const, ref: "alpha-one" }];
    expect(pinPatch(pins, [{ ref_kind: "RUN", ref: RUN_B }])).toBeNull();
    expect(pinPatch(pins, [{ ref_kind: "RUN", ref: RUN_A }])).toEqual({ pin: [{ ref_kind: "RUN", ref: RUN_A }], unpin: [{ ref_kind: "RUN", ref: RUN_B }] });
    expect(pinPatch(pins, [{ ref_kind: "ALPHA", ref: "alpha-two" }])).toEqual({ pin: [{ ref_kind: "ALPHA", ref: "alpha-two" }], unpin: [] });
    const chips = [{ label: "@run", refs: [{ ref_kind: "RUN" as const, ref: RUN_A }] }, { label: "@window", refs: [] }, { label: "@chart", refs: [{ ref_kind: "MARKET" as const, ref: "mkt_x" }] }];
    expect(chipPinPlan("what does @window say", chips, pins)).toBeNull();
    expect(chipPinPlan("what does @run say", chips, pins)).toEqual({ pin: [{ ref_kind: "RUN", ref: RUN_A }], unpin: [{ ref_kind: "RUN", ref: RUN_B }], chips: ["@run"] });
  });

  it("the candidates are what the snapshot and this view hold, minus what is pinned", () => {
    const snap = snapshot({ axes: { ...snapshot().axes, run: { run_id: RUN_A, link_verified: true }, draft: { draft_id: DFT, head_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa", head_seq: 1, head_digest: `sha256:${"a".repeat(64)}`, registration: { state: "NOT_REGISTERED", alpha_version_id: null } } } });
    expect(pinCandidates(snap, [{ ref_kind: "DATASET", ref: "crypto-binance-1m" }]).map((item) => `${item.ref.ref_kind}:${item.ref.ref}`)).toEqual([`DRAFT:${DFT}`, `RUN:${RUN_A}`, "DATASET:crypto-binance-1m"]);
    const pinnedDraft = { ...snap, context: { ...snap.context, pinned_refs: [{ ref_kind: "DRAFT" as const, ref: DFT }] } };
    expect(pinCandidates(pinnedDraft, []).map((item) => item.ref.ref_kind)).toEqual(["RUN"]);
    expect(pinCandidates(null, [])).toEqual([]);
  });
});

/* ------------------------------------------------------------- 01 · QF-01-05 */

describe("S12-A3I · QF-01-05 generic Pin to session / Unpin on 01", () => {
  const draftAxis = { draft_id: DFT, head_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa", head_seq: 1, head_digest: `sha256:${"a".repeat(64)}`, registration: { state: "NOT_REGISTERED" as const, alpha_version_id: null } };
  const withPins = (pinned_refs: SessionSnapshot["context"]["pinned_refs"], actions = [affordance(), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })]) =>
    snapshot({ available_actions: actions, context: { ...snapshot().context, pinned_refs }, axes: { ...snapshot().axes, draft: draftAxis, run: { run_id: RUN_A, link_verified: true } } });
  async function open01(snap: SessionSnapshot, handler?: Handler) {
    serve(snap, handler);
    renderAt(sessionPath(SID));
    await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
    await screen.findByText(/snapshot 4/);
  }

  it("the brief card's Pin to session pins the working draft (one context.update at the snapshot's revision); nothing else is written", async () => {
    await open01(withPins([]));
    const card = document.querySelector("[data-brief-card]") as HTMLElement;
    const pin = await within(card).findByRole("button", { name: "Pin to session" });
    expect(pin.getAttribute("title")).toContain(`pins DRAFT ${DFT}`);
    fireEvent.click(pin);
    await waitFor(() => expect(of("/context", "PATCH")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toEqual({ expected_revision: 1, pin: [{ ref_kind: "DRAFT", ref: DFT }] });
    expect(writes()).toHaveLength(1);
  });

  it("the Context tab lists every ref this screen holds and the session does not pin, each with the same Pin to session; a run replaces the pinned run", async () => {
    await open01(withPins([{ ref_kind: "RUN", ref: RUN_B }]));
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const draftRow = await waitFor(() => document.querySelector(`[data-pin-candidate="DRAFT:${DFT}"]`) as HTMLElement);
    const runRow = document.querySelector(`[data-pin-candidate="RUN:${RUN_A}"]`) as HTMLElement;
    expect(runRow).not.toBeNull();
    expect(within(draftRow).getByRole("button", { name: "Pin to session" })).toBeTruthy();
    fireEvent.click(within(runRow).getByRole("button", { name: "Pin to session" }));
    await waitFor(() => expect(of("/context", "PATCH")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toEqual({ expected_revision: 1, pin: [{ ref_kind: "RUN", ref: RUN_A }], unpin: [{ ref_kind: "RUN", ref: RUN_B }] });
  });

  it("a pinned working draft shows Unpin on the brief card, and nothing is left to pin on the Context tab", async () => {
    await open01(withPins([{ ref_kind: "DRAFT", ref: DFT }, { ref_kind: "RUN", ref: RUN_A }]));
    const card = document.querySelector("[data-brief-card]") as HTMLElement;
    expect(within(card).queryByRole("button", { name: "Pin to session" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Unpin" }));
    await waitFor(() => expect(of("/context", "PATCH")).toHaveLength(1));
    expect(of("/context", "PATCH")[0]!.body).toEqual({ expected_revision: 1, unpin: [{ ref_kind: "DRAFT", ref: DFT }] });
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(document.querySelector("[data-pin-candidates-empty]")).not.toBeNull();
  });

  it("without a context.update row Pin to session is disabled with its typed reason; a refused pin is said and nothing is drawn as pinned", async () => {
    await open01(withPins([], [affordance()]));
    const card = document.querySelector("[data-brief-card]") as HTMLElement;
    expect(within(card).getByRole("button", { name: "Pin to session" })).toHaveProperty("disabled", true);
    cleanup();
    vi.unstubAllGlobals();
    await open01(withPins([]), (url, method) => (url.endsWith("/context") && method === "PATCH" ? json(400, { error: { code: "AI_NATIVE_CONTEXT_INVALID", message: "A session can pin at most 32 refs." }, request_id: "r" }) : undefined));
    fireEvent.click(within(document.querySelector("[data-brief-card]") as HTMLElement).getByRole("button", { name: "Pin to session" }));
    await waitFor(() => expect(document.querySelector("[data-context-refusal]")?.textContent).toMatch(/^context not changed · \S.+$/));
    expect(within(document.querySelector("[data-brief-card]") as HTMLElement).getByRole("button", { name: "Pin to session" })).toBeTruthy();
  });
});

/* ------------------------------------------------------------- 06 · QF-SH-16 */

describe("S12-A3I · QF-SH-16 a chip resolves its ref through context.update on Send", () => {
  async function open06(snap: SessionSnapshot, handler?: Handler) {
    serve(snap, handler);
    renderAt(nextPath(SID));
    await waitFor(() => expect(document.querySelector('[data-screen="06 Next Version"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector(`[data-chip-refs="DRAFT:${S7A1_DFT}"]`)).not.toBeNull());
  }
  const type = (text: string) => fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: text } });
  const send = () => fireEvent.click(screen.getByRole("button", { name: "Send" }));

  it("@source names the draft on screen; Send pins it first, then sends the words unchanged at the revision the pin answered", async () => {
    await open06(s7aSnapshot());
    const chip = screen.getByRole("button", { name: "@source" });
    expect(chip.getAttribute("title")).toContain(`Send pins DRAFT ${S7A1_DFT} first`);
    fireEvent.click(chip);
    type(`${(screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value}what changed against the parent?`);
    send();
    await waitFor(() => expect(of("/messages", "POST")).toHaveLength(1));
    const order = writes().map((call) => `${call.method} ${call.url.replace(API, "")}`);
    expect(order).toEqual([`PATCH /sessions/${SID}/context`, `POST /sessions/${SID}/messages`]);
    expect(of("/context", "PATCH")[0]!.body).toEqual({ expected_revision: 1, pin: [{ ref_kind: "DRAFT", ref: S7A1_DFT }] });
    expect(of("/messages", "POST")[0]!.body).toMatchObject({ text: "@source what changed against the parent?", context_revision: 2 });
  });

  it("a chip whose ref is pinned already, or a message that names no chip, writes no context revision", async () => {
    const pinned = s7aSnapshot();
    await open06({ ...pinned, context: { ...pinned.context, pinned_refs: [...pinned.context.pinned_refs, { ref_kind: "DRAFT", ref: S7A1_DFT }] } });
    expect(screen.getByRole("button", { name: "@source" }).getAttribute("title")).not.toContain("Send pins");
    type("@source what changed?");
    send();
    await waitFor(() => expect(of("/messages", "POST")).toHaveLength(1));
    expect(of("/context", "PATCH")).toHaveLength(0);
    cleanup();
    vi.unstubAllGlobals();
    await open06(s7aSnapshot());
    type("what changed, in words only?");
    send();
    await waitFor(() => expect(of("/messages", "POST")).toHaveLength(1));
    expect(of("/context", "PATCH")).toHaveLength(0);
  });

  it("a refused pin sends nothing: the refusal names the chip, the text stays, no turn is drawn", async () => {
    await open06(s7aSnapshot(), (url, method) => (url.endsWith("/context") && method === "PATCH" ? json(400, { error: { code: "AI_NATIVE_CONTEXT_INVALID", message: "A session can pin at most 32 refs." }, request_id: "r" }) : undefined));
    type("@source what changed?");
    send();
    await waitFor(() => expect(document.querySelector("[data-chip-refusal]")).not.toBeNull());
    expect(document.querySelector("[data-chip-refusal]")?.textContent).toMatch(/^not sent · @source not pinned · \S.+ · your text is kept$/);
    expect(of("/messages", "POST")).toHaveLength(0);
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("@source what changed?");
    expect(document.querySelector('[data-role="USER"]')).toBeNull();
  });
});
