/**
 * S12-P24 · screen 01, QF-01-07 / F32: the five Start entries. `Start from
 * template · SMA regime` / `Use template` and `Blank file` / `Start blank` are
 * `drafts.create` on the click and open 02 on that draft; `Open existing
 * alpha` opens a picker on 01 (UI_FIXTURE lane: fetch is stubbed; nothing here
 * is a real-lane receipt).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { sourceText } from "./sourceEditorTestUtils";
import type { SessionSnapshot } from "../api/types";
import { AI_NATIVE_START, AI_NATIVE_WRITE, sessionPath, writePath } from "../routes";
import { reasonText } from "../state/axes";
import { affordance, DFT, DR, draftDoc, draftRevision, json, listPage, r3Sources, revisionHeader, session, SID, snapshot, S4_SOURCE_BASE } from "./fixtures";
import { START_LOADING_REASON } from "../state/startDraft";
import { coldEntryDoc } from "./s11B1Fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const VERSION = "av_sma_regime_example_1_0_0";
const CATALOG = { schema_version: "research.dataset-catalog.v1", datasets: [] };
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Handler = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | Promise<Response> | undefined; // F91: a read that never answers

const head = revisionHeader({ revision_id: DR(1), seq: 1 }, S4_SOURCE_BASE);
const draft = () => draftDoc(head, { draft_id: DFT });
const WITH_CREATE = (snap: SessionSnapshot): SessionSnapshot => ({ ...snap, available_actions: [...snap.available_actions, affordance({ action_id: "drafts.create", effect_class: "APPLY_WORKSPACE" }), affordance({ action_id: "context.update", effect_class: "CONTEXT_ONLY" })] });

function serve(handler: Handler = () => undefined, snap: SessionSnapshot | null = null) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = handler(url, method, body);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (url === `${API}/drafts` && method === "POST") return json(201, draft());
      if (url.startsWith(`${API}/drafts/cold-entry`)) return json(200, coldEntryDoc());
      if (url === `${API}/drafts/${DFT}` && method === "GET") return json(200, draft());
      if (url.startsWith(`${API}/drafts/${DFT}/revisions/`)) return json(200, draftRevision(head, S4_SOURCE_BASE));
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, { items: [], current_preview_id: null, running_preview_id: null });
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([draft()], [{ alpha_id: "sma-regime-example", alpha_version_id: VERSION, version_label: "1.0.0", lifecycle_state: "DRAFT" }]));
      if (url.includes("/context") && method === "PATCH") return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: snap?.context.manifest, pinned_refs: [] });
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/snapshot") && snap) return json(200, snap);
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage(snap ? [session()] : []));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}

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
const whereState = () => JSON.parse(screen.getByTestId("where-state").textContent ?? "null");

function renderAt(entry: string | { pathname: string; state: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const posts = () => calls.filter((call) => call.method === "POST" && call.url === `${API}/drafts`);
const patches = () => calls.filter((call) => call.method === "PATCH" && call.url.includes("/context"));

async function enabled(name: string): Promise<HTMLButtonElement> {
  return waitFor(() => {
    const button = screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  });
}

async function openCold(handler?: Handler) {
  serve(handler);
  renderAt(AI_NATIVE_START);
  await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
}

async function openSession(snap: SessionSnapshot, handler?: Handler) {
  serve(handler, snap);
  renderAt(sessionPath(SID));
  await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
  await screen.findByText(/snapshot 4/);
}

const editor = () => waitFor(() => {
  const area = document.querySelector<HTMLElement>(".an-src-body [role='textbox'][aria-label='Source']");
  expect(area).not.toBeNull();
  return area!;
});

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P24 · the Start entries create the draft they name (QF-01-07)", () => {
  it.each([
    ["Start from template · SMA regime", { kind: "TEMPLATE", template_id: "sma-regime-example@1.1.0" /* A3-C (F10a) */ }],
    ["Use template", { kind: "TEMPLATE", template_id: "sma-regime-example@1.1.0" }],
    ["Blank file", { kind: "BLANK" }],
    ["Start blank", { kind: "BLANK" }],
  ])("%s on a cold 01: one drafts.create with that origin, 02 opens on the draft the server answered", async (name, origin) => {
    await openCold();
    fireEvent.click(await enabled(name));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.body).toMatchObject({ origin });
    expect(posts()[0]!.body).not.toHaveProperty("session_id");
    expect(typeof posts()[0]!.body?.idempotency_key).toBe("string");
    await waitFor(() => expect(where()).toBe(AI_NATIVE_WRITE));
    expect(whereState()).toEqual({ start_draft_id: DFT });
    expect(sourceText(await editor())).toBe(S4_SOURCE_BASE);
  });

  it("with a session the create carries it and 02 opens on the session", async () => {
    await openSession(WITH_CREATE(snapshot()));
    fireEvent.click(await enabled("Start from template · SMA regime"));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.body).toMatchObject({ session_id: SID });
    await waitFor(() => expect(where()).toBe(writePath(SID)));
    /* S12-A3I (owner's demo): the new draft is the session's working draft, so it is pinned even when no DRAFT was pinned. */
    expect(patches()).toHaveLength(1);
    expect(patches()[0]!.body).toMatchObject({ pin: [{ ref_kind: "DRAFT", ref: DFT }] });
    expect(patches()[0]!.body).not.toHaveProperty("unpin");
  });

  it("A3I: a refused pin stays on 01 with the refusal; 02 is not opened on a draft the agent cannot read", async () => {
    await openSession(WITH_CREATE(snapshot()), (url, method) =>
      url.includes("/context") && method === "PATCH" ? json(403, { error: { code: "AI_NATIVE_PERMISSION_DENIED", message: "no context write" }, request_id: "r" }) : undefined,
    );
    fireEvent.click(await enabled("Use template"));
    await waitFor(() => expect(document.querySelector("[data-start-draft-refusal]")?.textContent).toContain(`Use template · created ${DFT} · not pinned`));
    expect(where()).toBe(sessionPath(SID));
  });

  it("a pinned draft would win the draft axis, so the new draft takes its pin before 02 opens", async () => {
    const base = WITH_CREATE(snapshot());
    const older = "dft_olderolderolderolder";
    await openSession({ ...base, context: { ...base.context, pinned_refs: [{ ref_kind: "DRAFT", ref: older }] } });
    fireEvent.click(await enabled("Blank file"));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.body).toMatchObject({ pin: [{ ref_kind: "DRAFT", ref: DFT }], unpin: [{ ref_kind: "DRAFT", ref: older }] });
    await waitFor(() => expect(where()).toBe(writePath(SID)));
  });

  it("a reload of 02 reads the same draft from the server: the id is history state, the bytes are not", async () => {
    serve();
    renderAt({ pathname: AI_NATIVE_WRITE, state: { start_draft_id: DFT } });
    expect(sourceText(await editor())).toBe(S4_SOURCE_BASE);
    expect(calls.some((call) => call.method === "GET" && call.url === `${API}/drafts/${DFT}`)).toBe(true);
    expect(posts()).toHaveLength(0);
  });

  it("a refused create stays on 01 with the refusal; nothing is opened", async () => {
    await openCold((url, method) => (url === `${API}/drafts` && method === "POST" ? json(409, { error: { code: "AI_NATIVE_DRAFTS_NOT_ENABLED", message: "off" }, request_id: "r" }) : undefined));
    fireEvent.click(await enabled("Use template"));
    await waitFor(() => expect(document.querySelector("[data-start-draft-refusal]")?.textContent).toContain("Use template · not created"));
    expect(where()).toBe(AI_NATIVE_START);
  });

  it("two clicks are one command: the second control waits for the first answer", async () => {
    let release: (value: Response) => void = () => undefined;
    const held = new Promise<Response>((resolve) => { release = resolve; });
    serve();
    const stub = vi.mocked(fetch);
    const answer = stub.getMockImplementation()!;
    stub.mockImplementation(async (url, init) => {
      if (url === `${API}/drafts` && init?.method === "POST") {
        calls.push({ url: String(url), method: "POST", body: JSON.parse(String(init.body)) });
        return held;
      }
      return answer(url, init);
    });
    renderAt(AI_NATIVE_START);
    const button = await enabled("Start from template · SMA regime");
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    expect((screen.getByRole("button", { name: "Use template" }) as HTMLButtonElement).disabled).toBe(true);
    expect(posts()).toHaveLength(1);
    await act(async () => {
      release(json(201, draft()));
    });
    await waitFor(() => expect(where()).toBe(AI_NATIVE_WRITE));
    expect(posts()).toHaveLength(1);
  });

  it("F91 (A4 T_FIX): with a session whose snapshot is on its way the entries wait with the typed reason; the cold-entry row is not read and nothing is created unpinned", async () => {
    serve((url) => (url.includes("/snapshot") ? new Promise<Response>(() => undefined) : undefined), snapshot());
    renderAt(sessionPath(SID));
    await screen.findByText(`Start from template · SMA regime · ${START_LOADING_REASON}`);
    for (const name of ["Start from template · SMA regime", "Blank file"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Blank file" }));
    expect(posts()).toHaveLength(0);
    expect(patches()).toHaveLength(0);
    expect(calls.filter((call) => call.url.startsWith(`${API}/drafts/cold-entry`))).toHaveLength(0);
    expect(where()).toBe(sessionPath(SID));
  });

  it("the server's row decides: cold entry without drafts.create, or a session row disabled, says why and posts nothing", async () => {
    await openCold((url) => (url.startsWith(`${API}/drafts/cold-entry`) ? json(200, coldEntryDoc({ available_actions: [] })) : undefined));
    await waitFor(() => expect(document.querySelectorAll("[data-action-id='absent'] [data-reason]").length).toBeGreaterThan(0));
    expect((screen.getByRole("button", { name: "Blank file" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    vi.unstubAllGlobals();

    const base = snapshot();
    await openSession({ ...base, available_actions: [...base.available_actions, affordance({ action_id: "drafts.create", effect_class: "APPLY_WORKSPACE", enabled: false, reason_code: "AI_NATIVE_REASON_FLAG_OFF" })] });
    await screen.findByText(`Blank file · ${reasonText("AI_NATIVE_REASON_FLAG_OFF")}`);
    expect(posts()).toHaveLength(0);
  });
});

describe("S12-P24 · Open existing alpha opens a picker on 01 (QF-01-07)", () => {
  const picker = () => document.querySelector("[data-source-picker]") as HTMLElement | null;

  it("opens in place with the workspace's sources; nothing is written and nothing is opened", async () => {
    await openCold();
    const open = await enabled("Open existing alpha");
    fireEvent.click(open);
    await waitFor(() => expect(picker()?.textContent).toContain(`sma-regime-example · 1.0.0`));
    expect(picker()?.textContent).toContain(DFT);
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(where()).toBe(AI_NATIVE_START);
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
    fireEvent.click(open);
    expect(picker()).toBeNull();
  });

  it("a registered version opens as a child draft through drafts.create", async () => {
    await openCold();
    fireEvent.click(await enabled("Open existing alpha"));
    const row = await waitFor(() => within(picker() as HTMLElement).getByRole("button", { name: /registered · read-only/ }));
    await waitFor(() => expect((row as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(row);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.body).toMatchObject({ origin: { kind: "REGISTERED_VERSION", alpha_version_id: VERSION } });
    await waitFor(() => expect(where()).toBe(AI_NATIVE_WRITE));
    expect(whereState()).toEqual({ start_draft_id: DFT });
  });

  it("a workspace draft opens on 02 as it is: cold, nothing is written", async () => {
    await openCold();
    fireEvent.click(await enabled("Open existing alpha"));
    const row = await waitFor(() => within(picker() as HTMLElement).getByRole("button", { name: new RegExp(DFT) }));
    fireEvent.click(row);
    await waitFor(() => expect(where()).toBe(AI_NATIVE_WRITE));
    expect(whereState()).toEqual({ start_draft_id: DFT });
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("with a session a workspace draft is pinned through context.update before 02 opens", async () => {
    await openSession(WITH_CREATE(snapshot()));
    fireEvent.click(await enabled("Open existing alpha"));
    const row = await waitFor(() => within(picker() as HTMLElement).getByRole("button", { name: new RegExp(DFT) }));
    fireEvent.click(row);
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.body).toMatchObject({ pin: [{ ref_kind: "DRAFT", ref: DFT }] });
    await waitFor(() => expect(where()).toBe(writePath(SID)));
    expect(posts()).toHaveLength(0);
  });

  it("registered versions the server could not read say so", async () => {
    await openCold((url) =>
      url.startsWith(`${API}/authoring/sources`)
        ? json(200, { ...r3Sources([], []), registered: { availability: "UNAVAILABLE", entries: [], total: null, next_cursor: null, absence: { code: "AI_NATIVE_REASON_NONE", native_code: null, message: "x" } } })
        : undefined,
    );
    fireEvent.click(await enabled("Open existing alpha"));
    await waitFor(() => expect(picker()?.textContent).toContain("registered versions not read · AI_NATIVE_REASON_NONE"));
  });
});
