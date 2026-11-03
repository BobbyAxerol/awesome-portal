/**
 * S7-A1 · screen 06 Next version: source strand (lineage, child draft, diff,
 * Register, registered, Prepare next experiment) and decision strand
 * (accept, CAS conflict, reject, note-based decisions, capsule), from the B1
 * memory samples and the S4 fixtures served as the server would — never a
 * fixture switcher. No fake timers: every wait is on a read the screen made.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeAlphaProfile, AiNativeDecision, AiNativeResearchLineage, SessionSnapshot } from "../api/types";
import { NEXT_LINE } from "../screens/ReadResults";
import { checkIntent, checkLine, checkRequest } from "../screens/CheckCandidate"; // S11-A1
import { STEPS } from "../shell/AiNativeShell";
import { nextPath, resolveNavigationTarget, type NextEntryState } from "../routes";
import {
  ACCEPT,
  BRANCH_REASON,
  CAPSULES_OFF,
  CONFLICT_BLOCK,
  CREATE_CHILD,
  DEPRIORITIZE,
  EXPORT_CAPSULE,
  lineageRows,
  MEMORY_OFF,
  NOTE_REASON_BLOCK,
  PREPARE_NEXT,
  REGISTER_GO,
  REGISTER_STEPS,
  REJECT,
  STOP_HERE,
  RELOAD_REVIEW,
  registryRows,
} from "../state/nextVersion";
import { NO_EFFECTS } from "../state/readout";
import {
  draftRevision,
  DR,
  json,
  listPage,
  R3_REG,
  R3_VAL,
  r3Sources,
  RUN_A,
  S4_SOURCE_BASE,
  S4_SOURCE_CANDIDATE,
  barsPage, // S10-A1
  marketBinding, // S10-A1
  MKT, // S10-A1
  r3Parity, // S10-A1
  r3ParityList, // S10-A1
  s7aAccepted,
  s7aCapsule,
  s7aCompactions,
  s7aDraft,
  s7aLineage,
  s7aProposed,
  s7aRegistration,
  s7aRevisions,
  s7aSnapshot,
  s7aValidation,
  s7ErrorSample,
  s7Fixture,
  s7Profile,
  s7Sample,
  S7A1_DFT,
  S7_ACTOR,
  S7_ALPHA,
  S7_ASSESSMENT,
  S7_CHILD_VERSION,
  S7_PARENT,
  S7_PROFILE_REVISION,
  S7_PROFILE_REVISION_NEXT,
  session,
  SID,
} from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Override = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | Promise<Response | undefined> | undefined;

interface NextServer {
  snapshot: SessionSnapshot;
  profile: AiNativeAlphaProfile;
  lineage: AiNativeResearchLineage;
  draft: ReturnType<typeof s7aDraft> | null;
  extra?: Override;
}
let server: NextServer;

function activityPage() {
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 };
}

function serve(patch: Partial<NextServer> = {}) {
  calls = [];
  server = {
    snapshot: s7aSnapshot(),
    profile: { ...s7Profile(), profile_revision: S7_PROFILE_REVISION },
    lineage: s7aLineage(),
    draft: s7aDraft(),
    ...patch,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = await server.extra?.(url, method, body);
      if (answer) return answer;
      if (url.includes("/lineage")) return json(200, server.lineage, { ETag: server.lineage.etag });
      if (url.includes("/profiles/")) return json(200, server.profile);
      if (url.includes("/snapshot")) return json(200, server.snapshot);
      if (url.includes("/activity")) return json(200, activityPage());
      if (url.includes("/compactions")) return json(200, s7aCompactions());
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}/revisions/${DR(2)}`)) return json(200, draftRevision({ revision_id: DR(2), seq: 2, kind: "SAVE", parent_revision_id: DR(1) }, S4_SOURCE_CANDIDATE));
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}/revisions/${DR(1)}`)) return json(200, draftRevision({ revision_id: DR(1), seq: 1 }, S4_SOURCE_BASE));
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}/revisions`)) return json(200, s7aRevisions());
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}/previews`)) return json(200, { items: [], current_preview_id: null, running_preview_id: null });
      if (url.startsWith(`${API}/drafts/${S7A1_DFT}`) && method === "GET") return server.draft ? json(200, server.draft) : json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
      if (url.startsWith(`${API}/authoring/validations/`)) return json(200, s7aValidation());
      if (url.startsWith(`${API}/authoring/registrations/`)) return json(200, s7aRegistration());
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], [{ alpha_id: S7_ALPHA, alpha_version_id: S7_PARENT, version_label: "1.1.0", lifecycle_state: "DRAFT" }]));
      return json(200, listPage([session()]));
    }),
  );
}

let routerNavigate: NavigateFunction | null = null;
function NavigateProbe() {
  routerNavigate = useNavigate();
  return null;
}
function VerifyMarker() {
  const location = useLocation();
  return <div data-testid="verify-screen">{(location.state as { experiment_id?: string } | null)?.experiment_id ?? "no state"}</div>;
}

function renderAt(path: string, state?: NextEntryState) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[state ? { pathname: path, state } : path]}>
        <NavigateProbe />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/ai-native/verify/:sessionId" element={<VerifyMarker />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const NEXT = nextPath(SID);

async function open(patch: Partial<NextServer> = {}, state?: NextEntryState) {
  serve(patch);
  const utils = renderAt(NEXT, state);
  await waitFor(() => expect(document.querySelector('[data-screen="06 Next Version"]')).not.toBeNull());
  await waitFor(() => expect(gets("/snapshot").length).toBeGreaterThan(0));
  return utils;
}

function posts(fragment: string): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.includes(fragment));
}
function gets(fragment: string): Call[] {
  return calls.filter((call) => call.method === "GET" && call.url.includes(fragment));
}
function card(kind: string): HTMLElement {
  const element = document.querySelector(`[data-next-card="${kind}"]`);
  if (!element) throw new Error(`no card ${kind}`);
  return element as HTMLElement;
}
function decisionCard(id: string): HTMLElement {
  return document.querySelector(`[data-record="${id}"][data-next-card="decision"]`) as HTMLElement;
}
function recordLive(): { texts: string[]; stop: () => void } {
  const region = document.querySelector("[data-live-region]") as HTMLElement;
  const texts: string[] = [];
  const observer = new MutationObserver(() => {
    const text = region.textContent ?? "";
    if (text && texts[texts.length - 1] !== text) texts.push(text);
  });
  observer.observe(region, { childList: true, characterData: true, subtree: true });
  return { texts, stop: () => observer.disconnect() };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  routerNavigate = null;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------ pure parts */

describe("06 routes and selectors", () => {
  it("resolves ai_native_next to the session route or the cold entry; step 06 opens the cold screen", () => {
    expect(resolveNavigationTarget("ai_native_next", SID)).toBe(`/research/quantbt/ai-native/next/${SID}`);
    expect(resolveNavigationTarget("ai_native_next", null)).toBe("/research/quantbt/ai-native/next");
    expect(STEPS.find((step) => step.n === "06")?.to).toBe("/research/quantbt/ai-native/next");
  });

  it("keeps research edges and the registry lifecycle apart (06-A10, UXB-T072)", () => {
    const lineage = s7aLineage();
    const rows = lineageRows(lineage, "dft_titvnvchk722hfikpvve", "FIXTURE");
    const child = rows.find((row) => row.id === "dft_titvnvchk722hfikpvve");
    expect(child?.line).toBe(`derived_from_source ${S7_PARENT} · registered_as ${S7_CHILD_VERSION} · motivated_by_decision dcn_wjfuo5u7qx3xrc2onhlu`);
    expect(child?.title).toContain("separate from registry supersedes");
    expect(rows.every((row) => !row.line.includes("supersedes"))).toBe(true);
    const registry = registryRows(lineage);
    expect(registry.rows.map((row) => row.text)).toEqual([`${S7_CHILD_VERSION} · registry supersedes ${S7_PARENT}`, `${S7_PARENT} · registry supersedes nothing`]);
    expect(registry.head).toContain("separate from the research parent");
  });
});

/* ---------------------------------------------------------- cold entry */

describe("06 cold entry and the source strand", () => {
  it("opens cold with the picker and a usable chat, no run required (06-A01, UXB-T006)", async () => {
    serve();
    renderAt("/research/quantbt/ai-native/next");
    await waitFor(() => expect(document.querySelector("[data-next-picker]")).not.toBeNull());
    await waitFor(() => expect(document.querySelector(`[data-pick-version="${S7_PARENT}"]`)).not.toBeNull());
    expect(gets("/snapshot")).toHaveLength(0);
    expect(calls.some((call) => call.url.includes("/runs"))).toBe(false);
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "Suggest a controlled change." } });
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("06 Next", { selector: "[aria-current]" })).toBeTruthy();
  });

  it("creates a child draft from a never-run source: provenance shown, no evidence claimed, the decision carried (06-A01)", async () => {
    const proposed = s7aProposed();
    const created = s7aDraft();
    await open(
      {
        snapshot: s7aSnapshot({ draft: false, decision: proposed.record_id }),
        draft: null,
        profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION },
        extra: (url, method) => {
          if (url === `${API}/drafts` && method === "POST") {
            server.draft = created;
            return json(201, created);
          }
          return undefined;
        },
      },
      { decision_id: proposed.record_id },
    );
    await waitFor(() => expect(document.querySelector('[data-next-card="no-source"]')).not.toBeNull());
    expect(card("no-source").textContent).toContain(`${S7_PARENT} · exact revision · read-only`);
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    fireEvent.click(within(card("no-source")).getByRole("button", { name: CREATE_CHILD }));
    await waitFor(() => expect(posts("/drafts")).toHaveLength(1));
    expect(posts("/drafts")[0].body).toMatchObject({ origin: { kind: "REGISTERED_VERSION", alpha_version_id: S7_PARENT }, session_id: SID, research_context: { decision_id: proposed.record_id } });
    await waitFor(() => expect(document.querySelector('[data-next-card="child"]')).not.toBeNull());
    const child = card("child");
    expect(child.textContent).toContain(`derived_from_source ${S7_PARENT}`);
    expect(child.textContent).toContain(`UNBOUND · ${DR(2)} has no run`);
    expect(child.textContent).toContain("none claimed · the child inherits no run, evidence or claim");
    expect(document.querySelector(".an-identity-rest")?.textContent).toContain(`workspace draft · child of ${S7_PARENT}`);
    expect(calls.some((call) => call.method === "POST" && /experiments|runs|dispatch/.test(call.url))).toBe(false);
  });

  it("draws the lineage dock with research relations and the registry lifecycle apart; parent runs not inherited", async () => {
    await open();
    await waitFor(() => expect(document.querySelector("[data-lineage]")).not.toBeNull());
    const node = document.querySelector('[data-lineage-node="dft_titvnvchk722hfikpvve"] [data-node-line]');
    expect(node?.textContent).toContain(`derived_from_source ${S7_PARENT}`);
    const registry = document.querySelector("[data-registry-lifecycle]") as HTMLElement;
    expect(registry.textContent).toContain(`${S7_CHILD_VERSION} · registry supersedes ${S7_PARENT}`);
    expect(document.querySelector("[data-lineage]")?.querySelector("ol")?.textContent).not.toContain("supersedes");
    expect(document.querySelector("[data-dock-note]")?.textContent).toBe(`edits go to ${DR(2)}`);
  });

  it("shows the diff of the child head against its origin, and NOT_COMPUTED when the origin is not read", async () => {
    await open();
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    await waitFor(() => expect(document.querySelector("[data-diff]")).not.toBeNull());
    expect(document.querySelector("[data-diff]")?.textContent).toContain(`diff · ${DR(2)} against ${S7_PARENT}`);
    cleanup();
    await open({
      extra: (url) => (url.startsWith(`${API}/drafts/${S7A1_DFT}/revisions`) && !url.includes(`/revisions/`) ? json(200, { ...s7aRevisions(), items: [s7aRevisions().items[0]], complete: false, continuation: "c1" }) : undefined),
    });
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    await waitFor(() => expect(document.querySelector("[data-diff-absent]")?.textContent).toBe("NOT_COMPUTED · origin revision not on the first page"));
  });

  it("registers through one dialog, shows the registered card from the receipt, then Prepare next experiment posts once and opens 04 bound (06-A05, UXB-T007, HF-V1-24)", async () => {
    const receipt = s7aRegistration();
    await open({
      extra: (url, method) => {
        if (url === `${API}/authoring/registrations` && method === "POST") {
          server.draft = s7aDraft({ registered: true });
          server.snapshot = s7aSnapshot({ registered: true });
          return json(201, receipt);
        }
        if (url.endsWith("/experiments") && method === "POST") return json(201, { schema_version: "ai_native.experiment_create.v1", experiment: { experiment_id: "xpt_nextaaaaaaaaaaaaaaaa" } });
        return undefined;
      },
    });
    const live = recordLive();
    const header = document.querySelector("[data-header-cta]") as HTMLElement;
    await waitFor(() => expect(within(header).getByRole("button", { name: "Register 1.1.0" })).toBeTruthy());
    fireEvent.click(within(header).getByRole("button", { name: "Register 1.1.0" }));
    const dialog = screen.getByRole("dialog", { name: "Register 1.1.0" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(dialog.textContent).toContain(`${S7_PARENT} · stays read-only`);
    expect(dialog.textContent).toContain(`derived_from_source ${S7_PARENT} · research parent`);
    expect(dialog.textContent).toContain(`not required · ${DR(2)} has no run`);
    expect(dialog.textContent).toContain(REGISTER_STEPS);
    fireEvent.click(within(dialog).getByRole("button", { name: REGISTER_GO }));
    await waitFor(() => expect(posts("/authoring/registrations")).toHaveLength(1));
    expect(posts("/authoring/registrations")[0].body).toMatchObject({ validation_id: R3_VAL(1), acknowledged_source_digest: s7aValidation().source_digest });
    await waitFor(() => expect(document.querySelector('[data-next-card="registered"]')).not.toBeNull());
    const registered = card("registered");
    expect(registered.textContent).toContain(S7_CHILD_VERSION);
    expect(registered.querySelector("[data-registered-open]")?.getAttribute("href")).toMatch(new RegExp(`/lineage\\?av=${S7_CHILD_VERSION}$`));
    expect(registered.textContent).toContain(`${S7_PARENT} · unchanged · its run stays with ${S7_PARENT}`);
    expect(registered.textContent).toContain(`UNBOUND · no run of 1.1.0 yet`);
    expect(registered.textContent).toContain("read-only · edits need a next draft");
    expect(within(registered).getByRole("button", { name: "Create next draft" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Register 1.1.0" })).toBeNull();
    fireEvent.click(within(registered).getByRole("button", { name: PREPARE_NEXT }));
    await waitFor(() => expect(screen.getByTestId("verify-screen").textContent).toBe("xpt_nextaaaaaaaaaaaaaaaa"));
    expect(posts("/experiments")).toHaveLength(1);
    expect(posts("/experiments")[0].body).toMatchObject({ session_id: SID, spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_version_id: S7_CHILD_VERSION } } });
    expect(live.texts.filter((text) => text.includes(R3_REG))).toHaveLength(1);
    live.stop();
  });

  // S12-P11 w5 (walk-through #25): 06 sends no alpha id, so a draft without one is refused 422 REGISTRATION_ALPHA_ID_INVALID; Register says why instead.
  it("a draft without an alpha id is not offered Register on 06: disabled with the reason, nothing posted (walk-through #25)", async () => {
    await open({ draft: { ...s7aDraft(), alpha_id: null } });
    const header = document.querySelector("[data-header-cta]") as HTMLElement;
    const register = await waitFor(() => within(header).getByRole("button", { name: "Register 1.1.0" }));
    await waitFor(() => expect(register.hasAttribute("disabled")).toBe(true));
    const reason = document.getElementById(register.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
    expect(reason).toContain("alpha id");
    expect(reason).toContain("03 Refine");
    fireEvent.click(register);
    expect(screen.queryByRole("dialog", { name: "Register 1.1.0" })).toBeNull();
    expect(posts("/authoring/registrations")).toHaveLength(0);
  });

  it("keeps the dialog on a failed gate and prints the native refusal verbatim: nothing registered (06-A07)", async () => {
    await open({
      extra: (url, method) =>
        url === `${API}/authoring/registrations` && method === "POST"
          ? json(409, { error: { code: "AUTHORING_UPSTREAM_REFUSED", message: "gate 2 failed" }, request_id: "r1", details: { native_code: "RESEARCH_ALPHA_IMPORT_GATES_REQUIRED", native_status: 409 } })
          : undefined,
    });
    const header = document.querySelector("[data-header-cta]") as HTMLElement;
    await waitFor(() => expect(within(header).getByRole("button", { name: "Register 1.1.0" })).toBeTruthy());
    fireEvent.click(within(header).getByRole("button", { name: "Register 1.1.0" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Register 1.1.0" })).getByRole("button", { name: REGISTER_GO }));
    await waitFor(() => expect(document.querySelector("[data-confirm-refusal]")).not.toBeNull());
    const line = document.querySelector("[data-confirm-refusal]")?.textContent ?? "";
    expect(line.startsWith("not registered · 409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED · AUTHORING_UPSTREAM_REFUSED")).toBe(true);
    expect(line.endsWith("nothing registered")).toBe(true);
    expect(document.querySelector('[data-next-card="registered"]')).toBeNull();
  });
});

/* ------------------------------------------------------ decision strand */

describe("06 decision strand", () => {
  it("accepts against the profile revision on screen: accepted state, superseded kept, assessment unchanged (06-A03, 06-A08); live once", async () => {
    const proposed = s7aProposed();
    const result = s7aAccepted(proposed);
    await open({
      snapshot: s7aSnapshot({ decision: proposed.record_id }),
      profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => {
        if (url.endsWith(`/decisions/${proposed.record_id}/accept`) && method === "POST") {
          server.profile = { ...s7Profile({ decisions: [result.decision] }), profile_revision: S7_PROFILE_REVISION_NEXT };
          server.snapshot = s7aSnapshot({ decision: null });
          return json(200, result);
        }
        return undefined;
      },
    });
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    const before = decisionCard(proposed.record_id);
    expect(before.querySelector('[data-card-row="kind"]')?.textContent).toContain("ACCEPT_FOR_NEXT_TEST");
    expect(before.querySelector('[data-card-row="effects"]')?.textContent).toContain(NO_EFFECTS);
    expect(before.querySelector('[data-card-row="supersedes"]')?.textContent).toContain("dcn_ubokbzfukvlbd7dsl5ql · on accept");
    expect(before.querySelector('[data-card-row="profile"]')?.textContent).toContain(`expected revision ${S7_PROFILE_REVISION}`);
    expect(before.querySelector('[data-card-row="assessment"]')?.textContent).toContain(`${S7_ASSESSMENT} · INCONCLUSIVE`);
    const acceptButton = within(before).getByRole("button", { name: ACCEPT });
    expect(acceptButton.getAttribute("title")).toBe(
      `decisions.accept · against profile revision ${S7_PROFILE_REVISION} · records ${proposed.record_id} with you as actor · dcn_ubokbzfukvlbd7dsl5ql stays in history as superseded · assessments unchanged`,
    );
    const live = recordLive();
    fireEvent.click(acceptButton);
    await waitFor(() => expect(posts("/accept")).toHaveLength(1));
    expect(posts("/accept")[0].body).toMatchObject({ expected_profile_revision: S7_PROFILE_REVISION });
    expect(typeof posts("/accept")[0].body?.idempotency_key).toBe("string");
    await waitFor(() => expect(decisionCard(proposed.record_id).querySelector('[data-card-row="state"]')?.textContent).toContain("ACCEPTED"));
    const after = decisionCard(proposed.record_id);
    expect(after.querySelector('[data-card-row="actor"]')?.textContent).toContain("you · USER");
    expect(after.querySelector('[data-card-row="profile"]')?.textContent).toContain(`revision ${S7_PROFILE_REVISION_NEXT}`);
    expect(after.querySelector('[data-card-row="superseded"]')?.textContent).toContain("dcn_ubokbzfukvlbd7dsl5ql · SUPERSEDED · kept in history");
    expect(after.querySelector('[data-card-row="assessment"]')?.textContent).toContain(`${S7_ASSESSMENT} · INCONCLUSIVE · unchanged`);
    expect(within(after).queryByRole("button", { name: ACCEPT })).toBeNull();
    await waitFor(() => expect(gets("/profiles/").length).toBeGreaterThan(1));
    expect(live.texts.filter((text) => text.includes("ACCEPTED"))).toHaveLength(1);
    live.stop();
    expect(posts("/accept")).toHaveLength(1);
  });

  it("answers a 409 PROFILE_REVISION_CONFLICT with the merge view; no second accept before Reload and review (06-A09, UXB-T071)", async () => {
    const proposed = s7aProposed();
    const conflict = s7ErrorSample("decision-accept-conflict");
    await open({
      snapshot: s7aSnapshot({ decision: proposed.record_id }),
      profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => (url.endsWith("/accept") && method === "POST" ? json(conflict.status, conflict.body) : undefined),
    });
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    fireEvent.click(within(decisionCard(proposed.record_id)).getByRole("button", { name: ACCEPT }));
    await waitFor(() => expect(document.querySelector('[data-next-card="conflict"]')).not.toBeNull());
    const merge = card("conflict");
    expect(merge.textContent).toContain("revision prv_lfh5ultytfxbm4jxfibn");
    expect(merge.querySelector('[data-accepted-since="dcn_ubokbzfukvlbd7dsl5ql"]')?.textContent).toContain("PAUSE · Wait for a matched w3.");
    expect((within(decisionCard(proposed.record_id)).getByRole("button", { name: ACCEPT }) as HTMLButtonElement).disabled).toBe(true);
    expect(decisionCard(proposed.record_id).textContent).toContain(CONFLICT_BLOCK);
    expect(posts("/accept")).toHaveLength(1);
    const reads = gets("/profiles/").length;
    server.profile = { ...server.profile, profile_revision: "prv_lfh5ultytfxbm4jxfibn" };
    fireEvent.click(within(merge).getByRole("button", { name: RELOAD_REVIEW }));
    await waitFor(() => expect(gets("/profiles/").length).toBeGreaterThan(reads));
    await waitFor(() => expect((within(decisionCard(proposed.record_id)).getByRole("button", { name: ACCEPT }) as HTMLButtonElement).disabled).toBe(false));
    expect(decisionCard(proposed.record_id).querySelector('[data-card-row="profile"]')?.textContent).toContain("expected revision prv_lfh5ultytfxbm4jxfibn");
    expect(posts("/accept")).toHaveLength(1);
  });

  it("rejects through a dialog with an optional reason; nothing about the hypothesis is recorded", async () => {
    const proposed = s7aProposed();
    const rejected = s7Sample<AiNativeDecision>("decision-rejected", "aiNativeDecisionRejectV1");
    await open({
      snapshot: s7aSnapshot({ decision: proposed.record_id }),
      profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => {
        if (url.endsWith(`/decisions/${proposed.record_id}/reject`) && method === "POST") {
          const answer = { ...rejected, record_id: proposed.record_id };
          server.profile = { ...s7Profile({ decisions: [answer] }), profile_revision: S7_PROFILE_REVISION };
          return json(200, answer);
        }
        return undefined;
      },
    });
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    const rejectButton = within(decisionCard(proposed.record_id)).getByRole("button", { name: REJECT });
    expect(rejectButton.getAttribute("title")).toBe("rejects this proposal only · dcn_ubokbzfukvlbd7dsl5ql stays as it is");
    fireEvent.click(rejectButton);
    const dialog = screen.getByRole("dialog", { name: "Reject decision" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Keep proposal");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Reject decision" })).toBeNull();
    fireEvent.click(within(decisionCard(proposed.record_id)).getByRole("button", { name: REJECT }));
    const again = screen.getByRole("dialog", { name: "Reject decision" });
    fireEvent.change(within(again).getByLabelText("reason · optional"), { target: { value: "Edit the proposal instead." } });
    fireEvent.click(within(again).getByRole("button", { name: REJECT }));
    await waitFor(() => expect(posts("/reject")).toHaveLength(1));
    expect(posts("/reject")[0].body).toMatchObject({ reason: "Edit the proposal instead." });
    await waitFor(() => expect(decisionCard(proposed.record_id).querySelector("[data-card-status]")?.textContent).toBe("REJECTED"));
    expect(decisionCard(proposed.record_id).textContent).toContain("Edit the proposal instead.");
    expect(within(decisionCard(proposed.record_id)).queryByRole("button", { name: ACCEPT })).toBeNull();
  });

  it("S12-P19 D1: a note recorded right after a Reject gets its own card, not the rejected decision still in focus", async () => {
    const proposed = s7aProposed();
    const rejected = { ...s7Sample<AiNativeDecision>("decision-rejected", "aiNativeDecisionRejectV1"), record_id: proposed.record_id };
    const note: AiNativeDecision = { ...s7aProposed(), record_id: "dcn_noteaaaaaaaaaaaaaaaaa", decision: "PAUSE", rationale: "Stop here for now.", refs: [], assessment_ids: [],
      proposed_by: { actor_user_id: S7_ACTOR, source: "USER" }, would_supersede_decision_id: null };
    const snap = s7aSnapshot({ decision: proposed.record_id });
    await open({
      snapshot: { ...snap, context: { ...snap.context, pinned_refs: snap.context.pinned_refs.filter((ref) => ref.ref_kind !== "RUN") } },
      profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => {
        if (url.endsWith(`/decisions/${proposed.record_id}/reject`) && method === "POST") {
          server.profile = { ...s7Profile({ decisions: [rejected] }), profile_revision: S7_PROFILE_REVISION };
          return json(200, rejected);
        }
        if (url === `${API}/decisions` && method === "POST") {
          server.profile = { ...s7Profile({ decisions: [note, rejected] }), profile_revision: S7_PROFILE_REVISION };
          server.snapshot = s7aSnapshot({ decision: note.record_id });
          return json(201, note);
        }
        return undefined;
      },
    });
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    fireEvent.click(within(decisionCard(proposed.record_id)).getByRole("button", { name: REJECT }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Reject decision" })).getByRole("button", { name: REJECT }));
    await waitFor(() => expect(decisionCard(proposed.record_id).querySelector("[data-card-status]")?.textContent).toBe("REJECTED"));
    await waitFor(() => expect(document.querySelector('[data-next-card="no-evidence"]')).not.toBeNull());
    fireEvent.click(within(card("no-evidence")).getByRole("button", { name: STOP_HERE }));
    const form = screen.getByRole("form", { name: STOP_HERE });
    fireEvent.change(within(form).getByLabelText("reason"), { target: { value: "Stop here for now." } });
    fireEvent.click(within(form).getByRole("button", { name: "Record PAUSE" }));
    await waitFor(() => expect(posts("/decisions").filter((call) => call.url === `${API}/decisions`)).toHaveLength(1));
    await waitFor(() => expect(within(decisionCard(note.record_id)).getByRole("button", { name: ACCEPT })).toBeTruthy());
  });

  it("offers only note-based decisions without evidence: reason required, created PROPOSED, then accepted on its card; DEPRIORITIZE keeps the hypothesis (D-17, 06-A08, UXB-T070)", async () => {
    const note: AiNativeDecision = {
      ...s7aProposed(),
      record_id: "dcn_noteaaaaaaaaaaaaaaaaa",
      decision: "DEPRIORITIZE",
      rationale: "No run yet; other ideas first.",
      refs: [],
      assessment_ids: [],
      proposed_by: { actor_user_id: S7_ACTOR, source: "USER" },
      would_supersede_decision_id: null,
    };
    await open({
      snapshot: s7aSnapshot({ decision: null }),
      profile: { ...s7Profile(), profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => {
        if (url === `${API}/decisions` && method === "POST") {
          server.profile = { ...s7Profile({ decisions: [note] }), profile_revision: S7_PROFILE_REVISION };
          server.snapshot = s7aSnapshot({ decision: note.record_id });
          return json(201, note);
        }
        if (url.endsWith(`/decisions/${note.record_id}/accept`) && method === "POST") {
          const result = s7aAccepted(note);
          server.profile = { ...s7Profile({ decisions: [result.decision] }), profile_revision: S7_PROFILE_REVISION_NEXT };
          return json(200, result);
        }
        return undefined;
      },
    });
    await waitFor(() => expect(document.querySelector('[data-next-card="no-evidence"]')).not.toBeNull());
    const source = card("no-evidence");
    expect(source.textContent).toContain("no evidence yet");
    expect(source.textContent).toContain("DEPRIORITIZE · PAUSE · note-based, with a reason");
    expect(source.textContent).toContain("SUPPORTED_IN_SCOPE · CONTRADICTED_IN_SCOPE · they need evidence refs");
    fireEvent.click(within(source).getByRole("button", { name: DEPRIORITIZE }));
    const form = screen.getByRole("form", { name: DEPRIORITIZE });
    fireEvent.click(within(form).getByRole("button", { name: "Record DEPRIORITIZE" }));
    expect(document.querySelector("[data-note-blocked]")?.textContent).toBe(NOTE_REASON_BLOCK);
    expect(posts("/decisions")).toHaveLength(0);
    fireEvent.change(within(form).getByLabelText("reason"), { target: { value: "No run yet; other ideas first." } });
    fireEvent.click(within(form).getByRole("button", { name: "Record DEPRIORITIZE" }));
    await waitFor(() => expect(posts("/decisions")).toHaveLength(1));
    expect(posts("/decisions")[0].body).toMatchObject({ alpha_id: S7_ALPHA, decision: "DEPRIORITIZE", rationale: "No run yet; other ideas first.", refs: [], assessment_ids: [] });
    await waitFor(() => expect(within(decisionCard(note.record_id)).getByRole("button", { name: ACCEPT })).toBeTruthy());
    fireEvent.click(within(decisionCard(note.record_id)).getByRole("button", { name: ACCEPT }));
    await waitFor(() => expect(decisionCard(note.record_id).querySelector('[data-card-row="hypothesis"]')?.textContent).toContain("unchanged · DEPRIORITIZE is not a rejection"));
    expect(decisionCard(note.record_id).textContent).not.toMatch(/hypothesis rejected|verified/);
  });

  it("exports a refs-only capsule through its dialog: receipt with the redaction count and actor (06-A12)", async () => {
    const proposed = s7aProposed();
    await open({
      snapshot: s7aSnapshot({ decision: proposed.record_id, capsules: true }),
      profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => (url.endsWith("/capsules/exports") && method === "POST" ? json(201, s7aCapsule()) : undefined),
    });
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    fireEvent.click(within(decisionCard(proposed.record_id)).getByRole("button", { name: EXPORT_CAPSULE }));
    const dialog = screen.getByRole("dialog", { name: EXPORT_CAPSULE });
    expect(dialog.textContent).toContain("refs only");
    expect(dialog.textContent).toContain("target · workspace download");
    expect(dialog.textContent).toContain("provider egress · none");
    expect(document.activeElement?.textContent).toBe("Cancel");
    fireEvent.click(within(dialog).getByRole("button", { name: EXPORT_CAPSULE }));
    await waitFor(() => expect(posts("/capsules/exports")).toHaveLength(1));
    expect(posts("/capsules/exports")[0].body).toMatchObject({ session_id: SID, target: "WORKSPACE_DOWNLOAD", selection: { alpha_id: S7_ALPHA, include_decisions: true } });
    await waitFor(() => expect(document.querySelector("[data-capsule-receipt]")).not.toBeNull());
    expect(document.querySelector("[data-capsule-receipt]")?.textContent).toContain("cap_njrhzti42kkq2rkslxna · 2 refs redacted · provider egress NONE · actor you");
  });
});

/* ------------------------------------------------- scope, isolation, flags */

describe("06 one scope, isolation and flags", () => {
  it("header, card, Activity and Context agree on one draft scope (06-A14, UXB-T013)", async () => {
    await open();
    await waitFor(() => expect(document.querySelector('[data-next-card="child"]')).not.toBeNull());
    expect(document.querySelector(".an-identity-head")?.textContent).toContain(DR(2));
    expect(card("child").textContent).toContain(DR(2));
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(document.querySelector('[data-context-row="source"]')?.textContent).toContain(DR(2));
    await waitFor(() => expect(gets("/compactions")).toHaveLength(1));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.querySelector("[data-activity-scope]")?.textContent).toContain(DR(2));
    const branchReason = document.querySelector(".an-controls-reason")?.textContent ?? "";
    expect(branchReason).toContain(`Branch · ${BRANCH_REASON}`);
  });

  it("never paints a late profile of alpha A over alpha B (UXB-T009)", async () => {
    const SID_B = "ses_bbbbbbbbbbbbbbbbbbbb";
    const decisionA: AiNativeDecision = { ...s7aProposed(), record_id: "dcn_alphaaaaaaaaaaaaaaaaa" };
    const decisionB: AiNativeDecision = { ...s7aProposed(), record_id: "dcn_betabbbbbbbbbbbbbbbbb", alpha_id: "b-memory" };
    let releaseA: (() => void) | null = null;
    const heldA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    serve({
      extra: async (url) => {
        if (url.includes(`/sessions/${SID_B}/snapshot`)) return json(200, { ...s7aSnapshot({ alpha: "b-memory", draft: false }), session_id: SID_B });
        if (url.includes("/profiles/a-memory") && !url.includes("/lineage")) {
          await heldA;
          return json(200, { ...s7Profile({ decisions: [decisionA] }), profile_revision: S7_PROFILE_REVISION });
        }
        if (url.includes("/profiles/b-memory") && !url.includes("/lineage")) return json(200, { ...s7Profile({ decisions: [decisionB] }), alpha_id: "b-memory", profile_revision: S7_PROFILE_REVISION });
        if (url.includes("/profiles/b-memory/lineage")) return json(200, { ...s7aLineage(), alpha_id: "b-memory" });
        return undefined;
      },
    });
    renderAt(NEXT);
    await waitFor(() => expect(gets("/profiles/a-memory").length).toBeGreaterThan(0));
    await act(async () => {
      routerNavigate?.(nextPath(SID_B));
    });
    await waitFor(() => expect(decisionCard(decisionB.record_id)).not.toBeNull());
    await act(async () => {
      releaseA?.();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(decisionCard(decisionA.record_id)).toBeNull();
    expect(decisionCard(decisionB.record_id)).not.toBeNull();
  });

  it("flags off: the S6 snapshot opens 06 with every memory action disabled with its reason, no memory read", async () => {
    const proposed = s7aProposed();
    await open({ snapshot: s7aSnapshot({ memory: false, draft: false }), profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION } });
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    expect(document.querySelector("[data-memory-off]")?.textContent).toBe(MEMORY_OFF);
    const decision = decisionCard(proposed.record_id);
    expect((within(decision).getByRole("button", { name: ACCEPT }) as HTMLButtonElement).disabled).toBe(true);
    expect(decision.textContent).toContain(`${ACCEPT} · ${MEMORY_OFF}`);
    expect(decision.textContent).toContain(`${EXPORT_CAPSULE} · ${MEMORY_OFF}`);
    expect(card("no-source").textContent).toContain(CREATE_CHILD);
    expect((within(card("no-source")).getByRole("button", { name: CREATE_CHILD }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(document.querySelector("[data-header-cta]") as HTMLElement).getByRole("button") as HTMLButtonElement).disabled).toBe(true);
    expect(gets("/lineage")).toHaveLength(0);
    expect(gets("/compactions")).toHaveLength(0);
  });

  it("05 hands a decision to 06 as router state and the Next line to the session route", async () => {
    const proposed = s7aProposed();
    const fixture = s7Fixture("available", { profile: s7Profile({ decisions: [proposed] }) });
    calls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, body: undefined });
        if (url.includes("/readout")) return json(200, fixture.readout, { ETag: fixture.readout.etag });
        if (url.includes("/lineage")) return json(200, s7aLineage());
        if (url.includes("/profiles/")) return json(200, fixture.profile);
        if (url.includes("/exposures")) return json(200, fixture.exposures);
        if (url.includes("/snapshot")) return json(200, fixture.snapshot);
        if (url.includes("/activity")) return json(200, activityPage());
        if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([], []));
        if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
        if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
        if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(fixture.requestedSpec.status, fixture.requestedSpec.body);
        if (url.startsWith("/api/v1/quantbt/runs")) return json(200, { items: [], page: { has_more: false } });
        return json(200, listPage([session()]));
      }),
    );
    renderAt(`/research/quantbt/ai-native/read-results/${SID}`);
    await waitFor(() => expect(document.querySelector(`[data-record="${proposed.record_id}"] [data-review-decision]`)).not.toBeNull());
    expect(screen.getByRole("button", { name: NEXT_LINE })).toBeTruthy();
    fireEvent.click(document.querySelector(`[data-record="${proposed.record_id}"] [data-review-decision]`) as HTMLElement);
    await waitFor(() => expect(document.querySelector('[data-screen="06 Next Version"]')).not.toBeNull());
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    expect(document.querySelector("[data-entry-missing]")).toBeNull();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});

/* -------------------------------------------- S7-A-F1 · PV11 round 1 */
// S7-A-F1
describe("06 PV11 round 1 fixes", () => {
  it("B2: card, Context and memory values wrap at every width (white-space normal, never cut)", () => {
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    expect(css).toMatch(/\.an-next-card \.an-kv \.v,[\s\S]*?\[data-screen="06 Next Version"\] \[data-context-panel\] \.an-kv \.v,[\s\S]*?\{\s*white-space: normal;\s*overflow: visible;\s*overflow-wrap: anywhere;\s*word-break: break-word;\s*text-overflow: clip;/);
  });

  it("B3: a session load never reads the authoring sources; only the picker (Switch) does", async () => {
    await open();
    await waitFor(() => expect(document.querySelector('[data-next-card="child"]')).not.toBeNull());
    expect(gets("/authoring/sources")).toHaveLength(0);
    cleanup();
    await open({ snapshot: s7aSnapshot({ draft: false }), draft: null });
    await waitFor(() => expect(document.querySelector("[data-next-no-draft]")).not.toBeNull());
    expect(gets("/authoring/sources")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(gets("/authoring/sources")).toHaveLength(1));
    await waitFor(() => expect(document.querySelector(`[data-pick-version="${S7_PARENT}"]`)).not.toBeNull());
  });

  it("B4: every row title starts with the exact value shown", async () => {
    await open({ snapshot: s7aSnapshot({ decision: null }) });
    await waitFor(() => expect(document.querySelector('[data-next-card="child"]')).not.toBeNull());
    const rows = [...document.querySelectorAll("[data-next-card] .an-kv .v")] as HTMLElement[];
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      const title = row.getAttribute("title");
      if (title) expect(title.startsWith(row.textContent ?? "")).toBe(true);
    }
    const note = document.querySelector("[data-dock-note]") as HTMLElement;
    expect(note.getAttribute("title")?.startsWith(note.textContent ?? "")).toBe(true);
    expect(card("child").querySelector(".an-kv:nth-child(3) .v")?.getAttribute("title")).toBe(`derived_from_source ${S7_PARENT} · derived_from_source · research relation · separate from registry supersedes`);
  });

  it("B5: the capsule flag reads its own sentence, never `AI Native is switched off`", async () => {
    const proposed = s7aProposed();
    await open({ snapshot: s7aSnapshot({ decision: proposed.record_id }), profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION } });
    await waitFor(() => expect(decisionCard(proposed.record_id)).not.toBeNull());
    expect(decisionCard(proposed.record_id).textContent).toContain(`${EXPORT_CAPSULE} · ${CAPSULES_OFF}`);
    expect(decisionCard(proposed.record_id).textContent).not.toContain("AI Native is switched off");
  });
});
// end S7-A-F1

// S10-A1
describe("S10-A1 · 06 closeout items", () => {
  it("F10-01: an older PROPOSED decision opened from 05 is accepted against itself, not the newest proposal the affordance names", async () => {
    const newest = s7aProposed();
    const older: AiNativeDecision = { ...newest, record_id: "dcn_s10olderaaaaaaaaaaa", created_at_utc_ms: newest.created_at_utc_ms - 1000 };
    await open(
      {
        snapshot: s7aSnapshot({ decision: newest.record_id }),
        profile: { ...s7Profile({ decisions: [newest, older] }), profile_revision: S7_PROFILE_REVISION },
        extra: (url, method) => (url.endsWith(`/decisions/${older.record_id}/accept`) && method === "POST" ? json(200, s7aAccepted(older)) : undefined),
      },
      { decision_id: older.record_id },
    );
    await waitFor(() => expect(decisionCard(older.record_id)).not.toBeNull());
    const button = within(decisionCard(older.record_id)).getByRole("button", { name: ACCEPT }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(decisionCard(older.record_id).textContent).not.toContain("the newest proposal first");
    fireEvent.click(button);
    await waitFor(() => expect(posts("/accept")).toHaveLength(1));
    expect(posts("/accept")[0].url).toContain(`/decisions/${older.record_id}/accept`);
  });

  it("F10-01: a decision that is no longer a proposal stays disabled with its state", async () => {
    const newest = s7aProposed();
    const rejected: AiNativeDecision = { ...newest, record_id: "dcn_s10rejectedaaaaaaaa", state: "REJECTED" };
    await open({ snapshot: s7aSnapshot({ decision: newest.record_id }), profile: { ...s7Profile({ decisions: [newest, rejected] }), profile_revision: S7_PROFILE_REVISION } }, { decision_id: rejected.record_id });
    await waitFor(() => expect(decisionCard(rejected.record_id)).not.toBeNull());
    expect(within(decisionCard(rejected.record_id)).queryByRole("button", { name: ACCEPT })).toBeNull();
  });

  it("BR-84: the Context core rows read the approved core when the profile publishes one, the S7 absence otherwise", async () => {
    const core = {
      core_revision: "crv_s10cccccccccccccccc",
      revision_seq: 2,
      core_idea: { entry_id: "cor_s10nextideaaaaaaaaa", workspace_id: "ws1", alpha_id: S7_ALPHA, kind: "CORE_IDEA" as const, text: "regime gate before entry", refs: [], author: { actor_user_id: S7_ACTOR, source: "USER" as const }, session_id: SID, created_at_utc_ms: 1 },
      invariants: [],
      approved_by: S7_ACTOR,
      approved_at_utc_ms: 2,
      drafts: [],
      absence: null,
    };
    await open({ profile: { ...s7Profile(), profile_revision: S7_PROFILE_REVISION, core } });
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    await waitFor(() => expect(document.querySelector("[data-context-panel]")?.textContent).toContain("regime gate before entry · cor_s10nextideaaaaaaaaa"));
    expect(document.querySelector("[data-context-panel]")?.textContent).toContain("none approved in this revision");
    cleanup();
    await open();
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    await waitFor(() => expect(document.querySelector("[data-context-panel]")?.textContent).toContain("NOT_RECORDED · BR-84"));
  });

  it("S12-P19 D2: a DATASET binding says metadata only on 06; it never reads as bars in flight, and no bars are asked for", async () => {
    const snap = s7aSnapshot();
    await open({
      snapshot: { ...snap, context: { ...snap.context, pinned_refs: [...snap.context.pinned_refs, { ref_kind: "MARKET", ref: MKT }] } },
      extra: (url) => (url.startsWith(`${API}/market-context/${MKT}`) ? json(200, marketBinding({ source_kind: "DATASET", dataset_id: "crypto-binance-1m" })) : undefined),
    });
    await waitFor(() => expect(document.querySelector("[data-dataset-binding]")?.textContent).toBe("dataset metadata only · crypto-binance-1m · bars are not read here"));
    expect(document.querySelector(".an-chart-empty")?.textContent).not.toContain("reading bars");
    expect(gets("/bars")).toHaveLength(0);
  });

  it("F10-07: with a parity preview the chart draws the parent solid and the child dashed, as the layer rows and the chip say", async () => {
    const snap = s7aSnapshot();
    const parity = r3Parity();
    await open({
      snapshot: { ...snap, context: { ...snap.context, pinned_refs: [...snap.context.pinned_refs, { ref_kind: "MARKET", ref: MKT }] } },
      extra: (url) => {
        if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, barsPage());
        if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, marketBinding());
        if (url.startsWith(`${API}/drafts/${S7A1_DFT}/previews?mode=REFACTOR_PARITY`)) return json(200, r3ParityList([parity]));
        if (url.startsWith(`${API}/previews/${parity.preview_id}`)) return json(200, parity);
        return undefined;
      },
    });
    await waitFor(() => expect(document.querySelector('[data-next-chart] [data-role="BASELINE"]')).not.toBeNull());
    expect(document.querySelector('[data-next-chart] [data-role="BASELINE"]')?.getAttribute("data-stroke")).toBe("SOLID");
    expect(document.querySelector('[data-next-chart] [data-role="CANDIDATE"]')?.getAttribute("data-stroke")).toBe("DASHED");
    expect(document.body.textContent ?? "").toContain("parent solid · child dashed");
  });
});
// end S10-A1

// S11-A1
/* ---------------------------------------------------- S11-A1 · F10-05 Check reachable from 06 */

describe("S11-A1 · F10-05 Check candidate on 06", () => {
  const withCheck = (snap: SessionSnapshot): SessionSnapshot => ({
    ...snap,
    available_actions: [...snap.available_actions.filter((row) => row.action_id !== "authoring.validate"), { action_id: "authoring.validate", enabled: true, reason_code: "AI_NATIVE_REASON_NONE", reason_detail: null, target_ref: S7A1_DFT, effect_class: "CHAT", approval_requirement: "NONE", required_inputs: [] } as unknown as SessionSnapshot["available_actions"][number]],
  });

  it("shows the server's newest record of the head bytes after a reload (FAIL survives), then Check posts the 03 body once and re-reads the snapshot", async () => {
    const fail = { ...s7aValidation(), outcome: "FAIL" as const, statement: "gate 2 FAIL · restricted loader", validation_id: R3_VAL(2) };
    let snapshots = 0;
    await open({
      snapshot: withCheck(s7aSnapshot({ decision: null })),
      extra: (url, method) => {
        if (url.includes("/snapshot")) snapshots += 1;
        if (url.startsWith(`${API}/authoring/validations?`)) return json(200, { schema_version: "ai_native.validation_latest.v1", draft_id: S7A1_DFT, revision_id: DR(2), source_digest: s7aDraft().head.source_digest, axis: "FAIL", validation: fail, other_bytes: null, as_of_utc_ms: 1, etag: "\"latest\"" });
        if (method === "POST" && url === `${API}/authoring/validations`) return json(201, s7aValidation());
        return undefined;
      },
    });
    await waitFor(() => expect(document.querySelector("[data-check-candidate]")?.textContent).toContain(`${R3_VAL(2)} · FAIL`));
    const before = snapshots;
    const button = document.querySelector('[data-control="check-candidate"]') as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(posts("/authoring/validations")).toHaveLength(1));
    const draft = s7aDraft();
    expect(posts("/authoring/validations")[0].body).toMatchObject({ draft_id: S7A1_DFT, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, session_id: SID });
    await waitFor(() => expect(document.querySelector("[data-check-candidate]")?.textContent).toContain(`${s7aValidation().validation_id} · PASS`));
    await waitFor(() => expect(snapshots).toBeGreaterThan(before));
  });

  it("without the server's authoring.validate the control says why; nothing is posted", async () => {
    await open({ snapshot: { ...s7aSnapshot({ decision: null }), available_actions: s7aSnapshot({ decision: null }).available_actions.filter((row) => row.action_id !== "authoring.validate") } });
    await waitFor(() => expect(document.querySelector("[data-check-candidate]")).not.toBeNull());
    expect(document.querySelector("[data-check-candidate]")?.textContent).toContain("Check candidate · not offered in this session");
    expect(document.querySelector('[data-control="check-candidate"]')).toBeNull();
    expect(posts("/authoring/validations")).toHaveLength(0);
  });

  it("03 and 06 share one Check intent and body", () => {
    const draft = s7aDraft();
    expect(checkIntent(draft)).toBe(`check:${draft.draft_id}:${draft.head.revision_id}:${draft.head.source_digest}`);
    expect(checkRequest(draft, SID, false, "k")).toEqual({ draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: "k" });
    expect(checkLine(null, draft.head.source_digest)).toMatchObject({ value: "NOT_RUN · no check on these bytes", absent: true });
  });
});
// end S11-A1

// S12-A3I (owner's A→Z demo on the cell, 2026-11-03)
describe("A3I · 06 working draft pin and the Register gate on a child equal to its parent", () => {
  const OTHER = "dft_parentparentparentpa";
  const contextAnswer = () => json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: s7aSnapshot().context.manifest, pinned_refs: [] });

  it("Create next draft pins the child as the session's DRAFT, so the agent reads the draft the screen shows", async () => {
    const created = s7aDraft();
    await open({
      snapshot: s7aSnapshot({ draft: false }),
      draft: null,
      extra: (url, method) => {
        if (url === `${API}/drafts` && method === "POST") {
          server.draft = created;
          return json(201, created);
        }
        if (url.includes("/context") && method === "PATCH") return contextAnswer();
        return undefined;
      },
    });
    await waitFor(() => expect(document.querySelector('[data-next-card="no-source"]')).not.toBeNull());
    fireEvent.click(within(card("no-source")).getByRole("button", { name: CREATE_CHILD }));
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH" && call.url.includes("/context"))).toHaveLength(1));
    expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ pin: [{ ref_kind: "DRAFT", ref: created.draft_id }] });
  });

  it("an unedited child (its bytes are the parent's registered version, checked on the parent's draft) says why Register is off; never 'reading the gate receipt'", async () => {
    const base = s7aSnapshot();
    const snap: SessionSnapshot = { ...base, axes: { ...base.axes, draft: { ...base.axes.draft!, registration: { state: "DRAFT", alpha_version_id: S7_PARENT, locked: false } } } };
    await open({
      snapshot: snap,
      draft: { ...s7aDraft(), registration: { state: "DRAFT", alpha_version_id: S7_PARENT, registration_id: null } },
      extra: (url) => (url.startsWith(`${API}/authoring/validations/`) ? json(200, { ...s7aValidation(), draft_id: OTHER }) : undefined),
    });
    const header = document.querySelector("[data-header-cta]") as HTMLElement;
    await waitFor(() => {
      const register = within(header).getAllByRole("button").find((button) => button.textContent?.startsWith("Register")) as HTMLButtonElement;
      expect(register.disabled).toBe(true);
      const reason = document.getElementById(register.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
      expect(reason).toContain(`already registered · ${S7_PARENT}`);
      expect(reason).not.toContain("reading the gate receipt");
    });
    expect(posts("/authoring/registrations")).toHaveLength(0);
  });

  it("a check on the same bytes that belongs to another draft is named, not waited on; nothing is registered for the other draft", async () => {
    await open({ extra: (url) => (url.startsWith(`${API}/authoring/validations/`) ? json(200, { ...s7aValidation(), draft_id: OTHER }) : undefined) });
    const header = document.querySelector("[data-header-cta]") as HTMLElement;
    await waitFor(() => {
      const register = within(header).getAllByRole("button").find((button) => button.textContent?.startsWith("Register")) as HTMLButtonElement;
      expect(register.disabled).toBe(true);
      const reason = document.getElementById(register.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
      expect(reason).toContain(OTHER);
      expect(reason).not.toContain("reading the gate receipt");
    });
    expect(posts("/authoring/registrations")).toHaveLength(0);
  });
});
// end S12-A3I
