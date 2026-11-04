/**
 * S12-P24 · screen 06 Next version, QF-06-11: selection in Details from the
 * capsule list. A row is selected by a click; the drawer draws what
 * `GET capsules/exports/{id}` answered for that capsule (UI_FIXTURE lane:
 * fetch is stubbed; nothing here is a real-lane receipt).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeCapsuleList, AiNativeCapsuleManifest } from "../api/types";
import { nextPath } from "../routes";
import { CAPSULES_MORE, capsuleManifestLine } from "../state/nextVersion";
import { json, listPage, s7aCompactions, s7aDraft, s7aLineage, s7aRegistration, s7aSnapshot, s7Profile, S7A1_DFT, s7Sample, S7_ALPHA, S7_PROFILE_REVISION, session, SID } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const CAP_A = "cap_njrhzti42kkq2rkslxna";
const CAP_B = "cap_aaaaaaaaaaaaaaaaaaaa";
const CAP_C = "cap_bbbbbbbbbbbbbbbbbbbb";
type Call = { url: string; method: string };
let calls: Call[] = [];

const summary = (capsule_id: string, ref_count: number) => ({
  capsule_id,
  session_id: SID,
  alpha_id: S7_ALPHA,
  manifest_digest: `sha256:${"a".repeat(64)}`,
  ref_count,
  redacted_count: 2,
  target: "WORKSPACE_DOWNLOAD",
  egress: { provider_egress: "NONE" },
  created_at_utc_ms: 1,
  retention: { state: "NO_POLICY", until_utc_ms: null },
});
const list = (items: ReturnType<typeof summary>[], next_cursor: string | null) =>
  ({ schema_version: "ai_native.capsule_list.v1", session_id: SID, items, next_cursor, complete: next_cursor === null, imports_enabled: true, available_actions: [], etag: '"capsules-1"', as_of_utc_ms: 1 }) as unknown as AiNativeCapsuleList;

const SAMPLE = s7Sample<AiNativeCapsuleManifest>("capsule-manifest-redacted", "aiNativeCapsuleExportGetV1");
const manifestOf = (capsule_id: string): AiNativeCapsuleManifest => ({ ...SAMPLE, capsule_id, refs: capsule_id === CAP_A ? SAMPLE.refs : SAMPLE.refs.slice(0, 2) });

function serve() {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method });
      if (url.startsWith(`${API}/capsules/exports?`)) return json(200, url.includes("cursor=") ? list([summary(CAP_C, 1)], null) : list([summary(CAP_A, 6), summary(CAP_B, 2)], "next-page"));
      if (url === `${API}/capsules/exports/${CAP_A}`) return json(200, manifestOf(CAP_A), { ETag: '"m-a"' });
      if (url === `${API}/capsules/exports/${CAP_B}`) return json(200, manifestOf(CAP_B), { ETag: '"m-b"' });
      if (url === `${API}/capsules/exports/${CAP_C}`) return json(404, { error: { code: "AI_NATIVE_CAPSULE_NOT_FOUND", message: "No such capsule." } });
      if (url.startsWith(`${API}/capsules/selection`)) return json(404, { error: { code: "NOT_ASKED", message: "not asked" } });
      if (url.includes("/lineage")) return json(200, s7aLineage());
      if (url.includes("/profiles/")) return json(200, { ...s7Profile(), profile_revision: S7_PROFILE_REVISION });
      if (url.includes("/snapshot")) return json(200, s7aSnapshot({ capsules: true }));
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/compactions")) return json(200, s7aCompactions());
      if (url.startsWith(`${API}/drafts/`) && url.includes("/previews")) return json(200, { items: [], current_preview_id: null, running_preview_id: null });
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}`) && method === "GET" && !url.includes("/revisions")) return json(200, s7aDraft());
      if (url.startsWith(`${API}/authoring/registrations/`)) return json(200, s7aRegistration());
      return json(200, listPage([session()]));
    }),
  );
}

async function openDetails() {
  serve();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[nextPath(SID)]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelector('[data-screen="06 Next Version"]')).not.toBeNull());
  fireEvent.click(await screen.findByRole("button", { name: "Details ›" }));
  const drawer = screen.getByRole("dialog", { name: "Details" });
  await waitFor(() => expect(drawer.textContent).toContain(CAP_A));
  return drawer;
}

const selected = () => document.querySelector("[data-capsule-selected]") as HTMLElement | null;
const reads = (id: string) => calls.filter((call) => call.method === "GET" && call.url === `${API}/capsules/exports/${id}`);

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P24 · selection in Details from the capsule list (QF-06-11)", () => {
  it("nothing is read until a row is selected; a selected row draws the server's manifest; another row replaces it; a second click clears it; nothing is written", async () => {
    const drawer = await openDetails();
    expect(selected()).toBeNull();
    expect(reads(CAP_A)).toHaveLength(0);

    fireEvent.click(within(drawer).getByRole("button", { name: `select ${CAP_A}` }));
    await waitFor(() => expect(selected()?.textContent).toContain(capsuleManifestLine(manifestOf(CAP_A))));
    expect(selected()?.textContent).toContain(CAP_A);
    expect(selected()?.textContent).toContain("OBSERVATION obs_xgs25vkchk2i4ml4unpd");
    expect(selected()?.textContent).toContain(`manifest digest ${SAMPLE.manifest_digest}`);
    expect(within(drawer).getByRole("button", { name: `select ${CAP_A}` }).getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(`[data-capsule-row="${CAP_A}"]`)?.getAttribute("aria-current")).toBe("true");

    fireEvent.click(within(drawer).getByRole("button", { name: `select ${CAP_B}` }));
    await waitFor(() => expect(selected()?.textContent).toContain(capsuleManifestLine(manifestOf(CAP_B))));
    expect(selected()?.textContent).not.toContain("RUN rrun_");
    expect(document.querySelector(`[data-capsule-row="${CAP_A}"]`)?.getAttribute("aria-current")).toBeNull();

    fireEvent.click(within(drawer).getByRole("button", { name: `select ${CAP_B}` }));
    expect(selected()).toBeNull();
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("the selection stays while paging, and a read the server refuses is typed", async () => {
    const drawer = await openDetails();
    fireEvent.click(within(drawer).getByRole("button", { name: `select ${CAP_A}` }));
    await waitFor(() => expect(selected()?.textContent).toContain(capsuleManifestLine(manifestOf(CAP_A))));
    fireEvent.click(within(drawer).getByRole("button", { name: CAPSULES_MORE }));
    await waitFor(() => expect(drawer.textContent).toContain(CAP_C));
    expect(selected()?.textContent).toContain(CAP_A);

    fireEvent.click(within(drawer).getByRole("button", { name: `select ${CAP_C}` }));
    await waitFor(() => expect(selected()?.textContent).toContain(`${CAP_C} · NOT_AVAILABLE`));
    expect(selected()?.querySelector(".absent, .an-absent")).not.toBeNull();
  });
});
