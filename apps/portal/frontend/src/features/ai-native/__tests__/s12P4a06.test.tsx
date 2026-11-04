/**
 * S12-P4A · screen 06 Next version: the matrix rows QF-06-03, QF-06-11,
 * QF-06-13, QF-06-14, QF-06-15 and QF-06-16, each driven by a click and
 * checked against the request it sends or the route it opens (UI_FIXTURE
 * lane: fetch is stubbed; nothing here is a real-lane receipt).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeAlphaProfile, AiNativeCapsuleList, SessionSnapshot } from "../api/types";
import { nextPath } from "../routes";
import { RETRACT_LABEL } from "../screens/ProfileRecords";
import { LIBRARY_DIALOG } from "../shell/LibraryDialog";
import {
  ANALYZE_OPENS,
  BRANCH_TITLE,
  CAPSULES_MORE,
  CAPSULES_NEWER,
  CREATE_CHILD,
  DRAFTS_NOT_OFFERED,
  KEEP_TITLE,
  NEEDS_REGISTERED,
  fullVerificationTitle,
} from "../state/nextVersion";
import {
  affordance,
  json,
  listPage,
  r3Sources,
  s7aCompactions,
  s7aDraft,
  s7aLineage,
  s7aRegistration,
  s7aSnapshot,
  s7Profile,
  S7A1_DFT,
  S7_ACTOR,
  S7_ALPHA,
  S7_CHILD_VERSION,
  S7_PARENT,
  S7_PROFILE_REVISION,
  S7_RETRACTABLE_OBS,
  session,
  SID,
} from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const CAP = "cap_njrhzti42kkq2rkslxna";
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
type Override = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;
let calls: Call[] = [];

interface Server {
  snapshot: SessionSnapshot;
  profile: AiNativeAlphaProfile;
  draft: ReturnType<typeof s7aDraft>;
  extra?: Override;
}
let server: Server;

function serve(patch: Partial<Server> = {}) {
  calls = [];
  server = { snapshot: s7aSnapshot(), profile: { ...s7Profile(), profile_revision: S7_PROFILE_REVISION }, draft: s7aDraft(), ...patch };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = server.extra?.(url, method, body);
      if (answer) return answer;
      if (url.includes("/lineage")) return json(200, s7aLineage());
      if (url.includes("/profiles/")) return json(200, server.profile);
      if (url.includes("/snapshot")) return json(200, server.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/compactions")) return json(200, s7aCompactions());
      if (url.startsWith(`${API}/drafts/`) && url.includes("/previews")) return json(200, { items: [], current_preview_id: null, running_preview_id: null });
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}`) && method === "GET" && !url.includes("/revisions")) return json(200, server.draft);
      if (url.startsWith(`${API}/authoring/registrations/`)) return json(200, s7aRegistration());
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], [{ alpha_id: S7_ALPHA, alpha_version_id: S7_PARENT, version_label: "1.1.0", lifecycle_state: "DRAFT" }]));
      return json(200, listPage([session()]));
    }),
  );
}

function Marker({ name }: { name: string }) {
  const params = useParams();
  const location = useLocation();
  return (
    <div>
      <div data-testid="marker">{`${name} ${Object.values(params).join(" ")}`.trim()}</div>
      <div data-testid="marker-search">{location.search}</div>
    </div>
  );
}

async function open(patch: Partial<Server> = {}) {
  serve(patch);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[nextPath(SID)]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/ai-native/write/:sessionId" element={<Marker name="write" />} />
          <Route path="/research/quantbt/ai-native/read-results/:sessionId" element={<Marker name="read" />} />
          <Route path="/research/quantbt/ai-native/verify/:sessionId" element={<Marker name="verify" />} />
          <Route path="/research/quantbt/runs/new" element={<Marker name="new-run" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelector('[data-screen="06 Next Version"]')).not.toBeNull());
  await waitFor(() => expect(calls.some((call) => call.url.includes("/snapshot"))).toBe(true));
}

const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.includes(fragment));
const gets = (fragment: string) => calls.filter((call) => call.method === "GET" && call.url.includes(fragment));

function openActions(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  return document.querySelector("[data-actions-popover]") as HTMLElement;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P4A · 06 records on Next (QF-06-14)", () => {
  it("retracts the actor's own record through its dialog: one POST with the reason, the tombstone from the re-read profile", async () => {
    const base = s7Profile();
    await open({
      extra: (url, method) => {
        if (url.includes(`/profile-records/${S7_RETRACTABLE_OBS}/retract`) && method === "POST") {
          server.profile = {
            ...server.profile,
            observations: base.observations.map((record) =>
              record.record_id === S7_RETRACTABLE_OBS ? { ...record, retracted: { retraction_id: "rtr_s12aaaaaaaaaaaaaaaa", actor_user_id: S7_ACTOR, reason: "wrong lane", at_utc_ms: 1791000000300 } } : record,
            ),
          };
          return json(200, { schema_version: "ai_native.record_retraction.v1", retraction_id: "rtr_s12aaaaaaaaaaaaaaaa", record_id: S7_RETRACTABLE_OBS, actor_user_id: S7_ACTOR, reason: "wrong lane", at_utc_ms: 1791000000300 });
        }
        return undefined;
      },
    });
    await waitFor(() => expect(document.querySelector(`[data-retract="${S7_RETRACTABLE_OBS}"]`)).not.toBeNull());
    fireEvent.click(document.querySelector(`[data-retract="${S7_RETRACTABLE_OBS}"]`) as HTMLElement);
    const dialog = screen.getByRole("dialog", { name: "Retract record" });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "wrong lane" } });
    fireEvent.click(within(dialog).getByRole("button", { name: RETRACT_LABEL }));
    await waitFor(() => expect(posts("/retract")).toHaveLength(1));
    expect(posts("/retract")[0].body).toMatchObject({ reason: "wrong lane", idempotency_key: expect.any(String) });
    await waitFor(() => expect(document.querySelector(`[data-tombstone="${S7_RETRACTABLE_OBS}"]`)).not.toBeNull());
  });

  it("accepts an agent proposal once through its dialog; without records.accept the button is disabled with its reason", async () => {
    const AGENT_OBS = "obs_s12agentaaaaaaaaaaa";
    const proposal = { ...s7Profile().observations[0], record_id: AGENT_OBS, review_status: "PROPOSED" as const, author: { actor_user_id: S7_ACTOR, source: "AGENT" as const }, retracted: null, accepted: null };
    const profile = { ...s7Profile({ observations: [proposal] }), profile_revision: S7_PROFILE_REVISION };
    const snap = s7aSnapshot();
    const withAccept = { ...snap, available_actions: [...snap.available_actions, affordance({ action_id: "records.accept", effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" })] };
    await open({
      snapshot: withAccept,
      profile,
      extra: (url, method) => {
        if (url.includes(`/profile-records/${AGENT_OBS}/accept`) && method === "POST") {
          server.profile = { ...profile, observations: [{ ...proposal, review_status: "RECORDED" as const, accepted: { acceptance_id: "rac_s12aaaaaaaaaaaaaaaa", actor_user_id: S7_ACTOR, at_utc_ms: 1791000000500 } }] };
          return json(200, { schema_version: "ai_native.record_acceptance.v1", acceptance_id: "rac_s12aaaaaaaaaaaaaaaa", record_id: AGENT_OBS, actor_user_id: S7_ACTOR, at_utc_ms: 1791000000500 });
        }
        return undefined;
      },
    });
    await waitFor(() => expect(document.querySelector(`[data-accept="${AGENT_OBS}"]`)).not.toBeNull());
    fireEvent.click(document.querySelector(`[data-accept="${AGENT_OBS}"]`) as HTMLElement);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Accept proposal" })).getByRole("button", { name: "Accept proposal" }));
    await waitFor(() => expect(document.querySelector(`[data-accepted="${AGENT_OBS}"]`)).not.toBeNull());
    expect(posts("/accept")).toHaveLength(1);
    cleanup();
    vi.unstubAllGlobals();

    await open({ profile });
    await waitFor(() => expect(document.querySelector(`[data-accept="${AGENT_OBS}"]`)).not.toBeNull());
    expect((document.querySelector(`[data-accept="${AGENT_OBS}"]`) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain("Accept proposal · accept is not offered in this session");
  });

  it("approves the core idea against the revision read (one POST with expected_core_revision)", async () => {
    const entry = (entry_id: string, kind: "CORE_IDEA" | "INVARIANT", text: string) => ({ entry_id, workspace_id: "ws1", alpha_id: S7_ALPHA, kind, text, refs: [], author: { actor_user_id: S7_ACTOR, source: "USER" as const }, session_id: SID, created_at_utc_ms: 1 });
    const core = { core_revision: "crv_s12aaaaaaaaaaaaaaaa", revision_seq: 1, core_idea: entry("cor_s12ideaaaaaaaaaaaaa", "CORE_IDEA", "volume shock momentum"), invariants: [], approved_by: S7_ACTOR, approved_at_utc_ms: 2, drafts: [entry("cor_s12invaaaaaaaaaaaaa", "INVARIANT", "fees matched")], absence: null };
    const snap = s7aSnapshot();
    await open({
      snapshot: { ...snap, available_actions: [...snap.available_actions, affordance({ action_id: "profile_core.approve", target_ref: S7_ALPHA, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" })] },
      profile: { ...s7Profile(), core, profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => (url.includes(`/profiles/${S7_ALPHA}/core/approve`) && method === "POST" ? json(409, { error: { code: "CORE_REVISION_CONFLICT", message: "x" }, request_id: "r", details: { current_core_revision: "crv_s12bbbbbbbbbbbbbbbb" } }) : undefined),
    });
    await waitFor(() => expect(document.querySelector("[data-core-panel]")).not.toBeNull());
    const panel = document.querySelector("[data-core-panel]") as HTMLElement;
    fireEvent.click(within(panel).getByRole("checkbox", { name: /fees matched/ }));
    fireEvent.click(within(panel).getByRole("button", { name: "Approve core" }));
    await waitFor(() => expect(posts("/core/approve")).toHaveLength(1));
    expect(posts("/core/approve")[0].body).toMatchObject({ expected_core_revision: "crv_s12aaaaaaaaaaaaaaaa", invariant_entry_ids: ["cor_s12invaaaaaaaaaaaaa"] });
    await waitFor(() => expect(panel.querySelector("[data-core-note]")?.textContent).toContain("current crv_s12bbbbbbbbbbbbbbbb"));
  });
});

describe("S12-P4A · 06 child drafts need the server's row (QF-06-03)", () => {
  it("without drafts.create every child-draft control is disabled with a typed NOT_ENABLED reason and nothing is posted", async () => {
    const snap = s7aSnapshot({ draft: false });
    await open({ snapshot: { ...snap, available_actions: snap.available_actions.filter((row) => row.action_id !== "drafts.create") } });
    await waitFor(() => expect(document.body.textContent).toContain(`${CREATE_CHILD} · ${DRAFTS_NOT_OFFERED}`));
    const reason = [...document.querySelectorAll("[data-reason]")].find((node) => node.textContent === `${CREATE_CHILD} · ${DRAFTS_NOT_OFFERED}`);
    expect(reason?.getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(document.querySelector(`[data-pick-version="${S7_PARENT}"]`)).not.toBeNull());
    const pick = document.querySelector(`[data-pick-version="${S7_PARENT}"]`) as HTMLElement;
    expect(within(pick).getByRole("button", { name: CREATE_CHILD }).hasAttribute("disabled")).toBe(true);
    expect(posts("/drafts")).toHaveLength(0);
  });

  it("with the row offered, the picker creates the child draft once from the exact parent", async () => {
    await open({ snapshot: s7aSnapshot({ draft: false }), extra: (url, method) => (url === `${API}/drafts` && method === "POST" ? json(201, s7aDraft()) : undefined) });
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(document.querySelector(`[data-pick-version="${S7_PARENT}"]`)).not.toBeNull());
    fireEvent.click(within(document.querySelector(`[data-pick-version="${S7_PARENT}"]`) as HTMLElement).getByRole("button", { name: CREATE_CHILD }));
    await waitFor(() => expect(posts("/drafts")).toHaveLength(1));
    expect(posts("/drafts")[0].body).toMatchObject({ origin: { kind: "REGISTERED_VERSION", alpha_version_id: S7_PARENT } });
  });
});

describe("S12-P4A · 06 composer rows run or route (QF-06-15, QF-06-16)", () => {
  it("Analyze this / Find counterexamples open 02, Compare / Save lesson open 05, Run this batch opens 04, each on this session", async () => {
    const cases: [string, string][] = [
      ["Analyze this", `write ${SID}`],
      ["Find counterexamples", `write ${SID}`],
      ["Compare with baseline", `read ${SID}`],
      ["Save lesson", `read ${SID}`],
      ["Run this batch", `verify ${SID}`],
    ];
    for (const [label, where] of cases) {
      await open();
      const pop = openActions();
      const button = within(pop).getByRole("button", { name: label });
      if (label === "Analyze this") expect(button.getAttribute("title")).toBe(ANALYZE_OPENS);
      fireEvent.click(button);
      expect((await screen.findByTestId("marker")).textContent).toBe(where);
      expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("Send to full verification opens New Run bound to the registered version and submits nothing; without one it says why", async () => {
    await open();
    let pop = openActions();
    expect(within(pop).getByRole("button", { name: "Send to full verification" }).hasAttribute("disabled")).toBe(true);
    expect(pop.textContent).toContain(`Send to full verification · ${NEEDS_REGISTERED}`);
    cleanup();
    vi.unstubAllGlobals();

    await open({ snapshot: s7aSnapshot({ registered: true }), draft: s7aDraft({ registered: true }) });
    await waitFor(() => expect(document.querySelector('[data-next-card="registered"]')).not.toBeNull());
    pop = openActions();
    const send = within(pop).getByRole("button", { name: "Send to full verification" });
    expect(send.getAttribute("title")).toBe(fullVerificationTitle(S7_CHILD_VERSION));
    fireEvent.click(send);
    expect((await screen.findByTestId("marker")).textContent).toBe("new-run");
    expect(screen.getByTestId("marker-search").textContent).toBe(`?alpha=${S7_ALPHA}&av=${S7_CHILD_VERSION}`);
    expect(posts("/experiments")).toHaveLength(0);
  });

  it("Keep this, try another direction says what it does (a child draft, no pins, no branch) and posts only drafts.create", async () => {
    expect(KEEP_TITLE).toContain("creates a child draft");
    expect(KEEP_TITLE).not.toContain("opens an unexecuted branch");
    await open({ snapshot: s7aSnapshot({ draft: false }), extra: (url, method) => (url === `${API}/drafts` && method === "POST" ? json(201, s7aDraft()) : undefined) });
    const pop = openActions();
    const keep = within(pop).getByRole("button", { name: "Keep this, try another direction" });
    expect(keep.getAttribute("title")).toContain(KEEP_TITLE);
    fireEvent.click(keep);
    await waitFor(() => expect(posts("/drafts")).toHaveLength(1));
    expect(posts("/branches")).toHaveLength(0);
  });

  it("Indicators opens the shared picker; the Branch words say what branches.create copies (QF-06-13)", async () => {
    expect(BRANCH_TITLE).toContain("that turn's pins copied once");
    expect(BRANCH_TITLE).toContain("cursor and picks are not carried");
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    expect(screen.getByRole("dialog", { name: LIBRARY_DIALOG })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const group = screen.getByRole("group", { name: "Agent controls" });
    expect(within(group).getByRole("button", { name: "Pause" }).getAttribute("data-action-id")).toBe("tasks.control"); // S12-P4B
    expect(within(group).getByRole("button", { name: "Pause" }).getAttribute("data-reason-kind")).not.toBe("NOT_BUILT");
  });
});

describe("S12-P4A · 06 capsule pages go both ways (QF-06-11)", () => {
  it("Older reads the next cursor; Newer returns to the first page the server answered", async () => {
    const first: AiNativeCapsuleList = {
      schema_version: "ai_native.capsule_list.v1",
      session_id: SID,
      items: [{ capsule_id: CAP, session_id: SID, alpha_id: S7_ALPHA, manifest_digest: `sha256:${"a".repeat(64)}`, ref_count: 4, redacted_count: 1, target: "WORKSPACE_DOWNLOAD", egress: { provider_egress: "NONE" }, created_at_utc_ms: 1, retention: { state: "PAST_RETENTION", retained_until_utc_ms: 2 } }],
      next_cursor: "next-page",
      complete: false,
      imports_enabled: true,
      available_actions: [],
      etag: '"capsules-1"',
      as_of_utc_ms: 1,
    };
    await open({
      snapshot: s7aSnapshot({ capsules: true }),
      extra: (url) => (url.startsWith(`${API}/capsules/exports?`) ? json(200, url.includes("cursor=") ? { ...first, items: [], next_cursor: null } : first) : undefined),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Details ›" }));
    const drawer = screen.getByRole("dialog", { name: "Details" });
    await waitFor(() => expect(drawer.textContent).toContain(CAP));
    expect(within(drawer).queryByRole("button", { name: CAPSULES_NEWER })).toBeNull();
    fireEvent.click(within(drawer).getByRole("button", { name: CAPSULES_MORE }));
    await waitFor(() => expect(gets("cursor=next-page")).toHaveLength(1));
    await waitFor(() => expect(drawer.textContent).toContain("no capsule of this session yet"));
    fireEvent.click(within(drawer).getByRole("button", { name: CAPSULES_NEWER }));
    await waitFor(() => expect(drawer.textContent).toContain(CAP));
    expect(within(drawer).queryByRole("button", { name: CAPSULES_NEWER })).toBeNull();
  });
});
