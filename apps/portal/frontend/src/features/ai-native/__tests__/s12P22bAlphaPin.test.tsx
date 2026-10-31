/**
 * S12-P22B (QF-01-05): an ALPHA gets a real pin and unpin. The Library dialog
 * lists what `GET authoring/sources` registered, one row per alpha, each with
 * `Pin to session`, or `Unpin` when the snapshot already pins it. Both send
 * `context.update` at the snapshot's revision; the row changes only when the
 * snapshot read says so.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { ContextRef, SessionSnapshot } from "../api/types";
import { sessionPath } from "../routes";
import { LIBRARY_DIALOG } from "../shell/LibraryDialog";
import { affordance, json, listPage, r3Sources, session, SID, snapshot } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const REGISTERED = [
  { alpha_id: "alpha-one", alpha_version_id: "av_alpha_one_1", version_label: "1.0.0", lifecycle_state: "ACTIVE" },
  { alpha_id: "alpha-one", alpha_version_id: "av_alpha_one_2", version_label: "1.1.0", lifecycle_state: "ACTIVE" },
  { alpha_id: "alpha-two", alpha_version_id: "av_alpha_two_1", version_label: "1.0.0", lifecycle_state: "ACTIVE" },
];

class FakeEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener(): void {}
  removeEventListener(): void {}
  close(): void {}
}

interface Server {
  pins: ContextRef[];
  revision: number;
  offered: boolean;
  sources: () => Response;
  patch: (body: { pin?: ContextRef[]; unpin?: ContextRef[] }) => Response | null;
}

let patches: Record<string, unknown>[] = [];
let sourcesReads = 0;

function server(patch: Partial<Server> = {}): Server {
  return { pins: [], revision: 3, offered: true, sources: () => json(200, r3Sources([], REGISTERED)), patch: () => null, ...patch };
}

function snapshotOf(state: Server): SessionSnapshot {
  const base = snapshot();
  return {
    ...base,
    context: { ...base.context, revision: state.revision, pinned_refs: state.pins },
    available_actions: [affordance({ context_revision: state.revision }), ...(state.offered ? [affordance({ action_id: "context.update", context_revision: state.revision, effect_class: "CONTEXT_ONLY" })] : [])],
  };
}

function serve(state: Server) {
  patches = [];
  sourcesReads = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/context") && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as { pin?: ContextRef[]; unpin?: ContextRef[] };
        patches.push(body as Record<string, unknown>);
        const refused = state.patch(body);
        if (refused) return refused;
        const gone = body.unpin ?? [];
        state.pins = [...state.pins.filter((pin) => !gone.some((item) => item.ref_kind === pin.ref_kind && item.ref === pin.ref)), ...(body.pin ?? [])];
        state.revision += 1;
        return json(200, { context_revision: state.revision, applied: true });
      }
      if (url.includes("/snapshot")) return json(200, snapshotOf(state));
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/authoring/sources`)) {
        sourcesReads += 1;
        return state.sources();
      }
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
    }),
  );
}

function open(path = sessionPath(SID)) {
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

async function library(): Promise<HTMLElement> {
  await screen.findByText(/snapshot 4/);
  fireEvent.click(await screen.findByRole("button", { name: "Alphas" }));
  return screen.getByRole("dialog", { name: LIBRARY_DIALOG });
}
const row = (id: string) => document.querySelector(`[data-library-alpha="${id}"]`) as HTMLElement | null;
const rowButton = async (id: string, name: string) => {
  await waitFor(() => expect(row(id)).not.toBeNull());
  return within(row(id) as HTMLElement).findByRole("button", { name });
};

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P22B QF-01-05 · pin and unpin an ALPHA from the Library dialog", () => {
  it("lists one row per registered alpha; Pin sends context.update at the snapshot's revision, then the row offers Unpin from the snapshot read", async () => {
    const state = server();
    serve(state);
    open();
    await library();
    const pin = await rowButton("alpha-one", "Pin to session");
    expect(document.querySelectorAll("[data-library-alpha]")).toHaveLength(2);
    await act(async () => {
      fireEvent.click(pin);
    });
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ expected_revision: 3, pin: [{ ref_kind: "ALPHA", ref: "alpha-one" }] });
    const unpin = await rowButton("alpha-one", "Unpin");
    await act(async () => {
      fireEvent.click(unpin);
    });
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ expected_revision: 4, unpin: [{ ref_kind: "ALPHA", ref: "alpha-one" }] });
    await rowButton("alpha-one", "Pin to session");
  });

  it("a pin outside the registered list keeps its row and its Unpin", async () => {
    serve(server({ pins: [{ ref_kind: "ALPHA", ref: "alpha-gone" }] }));
    open();
    await library();
    expect(await rowButton("alpha-gone", "Unpin")).toHaveProperty("disabled", false);
  });

  it("a row stays as it was when the server refuses: the refusal is said, nothing is drawn as pinned", async () => {
    serve(server({ patch: () => json(409, { error: { code: "CONTEXT_REVISION_CONFLICT", message: "moved" }, request_id: "r3" }) }));
    open();
    const dialog = await library();
    const pin = await rowButton("alpha-two", "Pin to session");
    await act(async () => {
      fireEvent.click(pin);
    });
    expect((await within(dialog).findByRole("alert")).textContent).toContain("context not changed");
    await rowButton("alpha-two", "Pin to session");
  });

  it("without a context.update row Pin to session is disabled with the typed reason", async () => {
    serve(server({ offered: false }));
    open();
    await library();
    const pin = await rowButton("alpha-one", "Pin to session");
    expect(pin).toHaveProperty("disabled", true);
    expect(row("alpha-one")?.querySelector("[data-reason-kind]")?.getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
  });

  it("the sources read is typed: unavailable names its code, empty says so, and more pages are not hidden", async () => {
    serve(server({ sources: () => json(200, { ...r3Sources([]), registered: { availability: "UNAVAILABLE", entries: [], total: null, next_cursor: null, absence: { code: "RESEARCH_REGISTRY_UNAVAILABLE", native_code: null, message: "x" } } }) }));
    const first = open();
    await library();
    await waitFor(() => expect(document.querySelector("[data-library-registered]")?.textContent).toContain("RESEARCH_REGISTRY_UNAVAILABLE"));
    first.unmount();
    serve(server({ sources: () => json(200, r3Sources([], [])) }));
    const second = open();
    await library();
    await waitFor(() => expect(document.querySelector("[data-library-registered]")?.textContent).toContain("no registered alpha yet"));
    second.unmount();
    serve(server({ sources: () => json(200, { ...r3Sources([], REGISTERED), registered: { availability: "AVAILABLE", entries: REGISTERED, total: 40, next_cursor: "c2", absence: null } }) }));
    open();
    await library();
    await waitFor(() => expect(document.querySelector("[data-library-registered]")?.textContent).toContain("first page · 3 of 40"));
  });

  it("nothing is read while the dialog is closed", async () => {
    serve(server());
    open();
    await screen.findByText(/snapshot 4/);
    expect(sourcesReads).toBe(0);
  });
});
