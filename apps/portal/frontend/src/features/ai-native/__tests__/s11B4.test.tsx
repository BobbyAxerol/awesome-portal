/**
 * S11-B4 · screen 06: research branches (BR-85), the evaluation scope
 * (BR-112), the server-bounded capsule selection (BR-116), the capsule
 * history and import (BR-116 / BR-83) and the egress gate of a refused
 * capsule target, served as the server would. Every control is the server's
 * affordance; a read that is absent keeps the S10 text.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type {
  AiNativeAlphaProfile,
  AiNativeBranchList,
  AiNativeCapsuleImportReceipt,
  AiNativeCapsuleList,
  AiNativeCapsuleSelection,
  AiNativeEvaluationScope,
  SessionSnapshot,
} from "../api/types";
import { nextPath } from "../routes";
import { ACTION_REASON_SENTENCES } from "../state/axes";
import {
  BRANCH_GO,
  BRANCH_HISTORY, // S12-A3I (QF-06-13)
  BRANCH_PINS, // S12-A3I (QF-06-13)
  BRANCH_REASON,
  EXPORT_CAPSULE,
  IMPORT_CAPSULE,
  IMPORT_PARSE_BLOCK,
  SELECTION_SERVER,
  SWITCH_REASON_BLOCK,
  SWITCH_RETRO,
} from "../state/nextVersion";
import { affordance, json, listPage, RUN_A, s7aCapsule, s7aCompactions, s7aDraft, s7aLineage, s7aProposed, s7aSnapshot, s7Profile, S7_ALPHA, S7_PROFILE_REVISION, session, SID } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const CHILD = "ses_bbbbbbbbbbbbbbbbbbbb";
const TURN = "trn_aaaaaaaaaaaaaaaaaaaa";
const BRN = "brn_aaaaaaaaaaaaaaaaaaaa";
const OBS_1 = "obs_aaaaaaaaaaaaaaaaaaaa";
const OBS_2 = "obs_bbbbbbbbbbbbbbbbbbbb";
const DCN_1 = "dcn_aaaaaaaaaaaaaaaaaaaa";
const CAP = "cap_njrhzti42kkq2rkslxna";
const DIGEST = `sha256:${"a".repeat(64)}`;

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
type Override = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;
let calls: Call[] = [];

function branchList(patch: Partial<AiNativeBranchList> = {}): AiNativeBranchList {
  return {
    schema_version: "ai_native.branch_list.v1",
    session_id: SID,
    parent: null,
    lineage: [{ session_id: SID, branch_id: null, depth: 0, through_utc_ms: null }],
    items: [],
    complete: true,
    inherited_exposure: { sessions: 0, holdout_touch: "EXPOSURE_REQUIRES_REVIEW" },
    available_actions: [affordance({ action_id: "branches.create", target_ref: TURN, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" })],
    etag: '"branches-1"',
    as_of_utc_ms: 1,
    ...patch,
  };
}

function scope(patch: Partial<AiNativeEvaluationScope> = {}): AiNativeEvaluationScope {
  return {
    schema_version: "ai_native.evaluation_scope.v1",
    session_id: SID,
    mode: "CAUSAL",
    scope_id: null,
    seq: 0,
    cutoff_rule: "T_OPEN_PLUS_INTERVAL_LE_CUTOFF",
    causal_task_kinds: ["AUTHORING"],
    inherited_from_branch_id: null,
    exposure: "KEPT",
    history: [],
    available_actions: [affordance({ action_id: "evaluation_scope.switch_retrospective", target_ref: SID, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" })],
    etag: '"scope-1"',
    as_of_utc_ms: 1,
    ...patch,
  };
}

function selection(): AiNativeCapsuleSelection {
  return {
    schema_version: "ai_native.capsule_selection.v1",
    session_id: SID,
    alpha_id: S7_ALPHA,
    records: [{ record_id: DCN_1, kind: "DECISION", run_id: null }, { record_id: OBS_1, kind: "OBSERVATION", run_id: RUN_A }, { record_id: OBS_2, kind: "OBSERVATION", run_id: RUN_A }],
    runs: [{ run_id: RUN_A, linked_by: "PIN" }],
    experiments: [],
    limits: { records: 32, runs: 9, experiments: 4 },
    truncated: { records: true, runs: false, experiments: false },
    excluded: { retracted: 1, not_readable: 2 },
    etag: '"selection-1"',
    as_of_utc_ms: 1,
  };
}

function capsuleList(): AiNativeCapsuleList {
  return {
    schema_version: "ai_native.capsule_list.v1",
    session_id: SID,
    items: [{ capsule_id: CAP, session_id: SID, alpha_id: S7_ALPHA, manifest_digest: DIGEST, ref_count: 4, redacted_count: 1, target: "WORKSPACE_DOWNLOAD",
      egress: { provider_egress: "NONE" }, created_at_utc_ms: 1, retention: { state: "PAST_RETENTION", retained_until_utc_ms: 2 } }],
    next_cursor: "next-page",
    complete: false,
    imports_enabled: true,
    available_actions: [affordance({ action_id: "capsules.import", target_ref: SID, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" })],
    etag: '"capsules-1"',
    as_of_utc_ms: 1,
  };
}

function importReceipt(): AiNativeCapsuleImportReceipt {
  return {
    schema_version: "ai_native.capsule_import.v1", import_id: "cim_aaaaaaaaaaaaaaaaaaaa", session_id: SID, source_capsule_id: CAP, source_manifest_digest: DIGEST,
    digest_verified: true, alpha_id: S7_ALPHA, trust: "UNTRUSTED_REFERENCE_DATA", instructions: "NONE", refs: [{ kind: "RUN", id: RUN_A, state: null, body_digest: null }], ref_count: 1,
    redactions: { count: 2, by_reason: { NOT_READABLE: 1, RETRACTED: 1, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0, INVALID_REF: 0 } }, actor_user_id: "usr_memory_a", created_at_utc_ms: 3,
    replayed: false,
  };
}

function serve(options: { snapshot?: SessionSnapshot; profile?: AiNativeAlphaProfile; extra?: Override } = {}) {
  calls = [];
  const snapshotBody = options.snapshot ?? s7aSnapshot();
  const profile = options.profile ?? { ...s7Profile(), profile_revision: S7_PROFILE_REVISION };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = options.extra?.(url, method, body);
      if (answer) return answer;
      if (url.includes("/lineage")) return json(200, s7aLineage());
      if (url.includes("/profiles/")) return json(200, profile);
      if (url.includes("/snapshot")) return json(200, snapshotBody);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/compactions")) return json(200, s7aCompactions());
      if (url.startsWith(`${API}/drafts/`) && url.includes("/previews")) return json(200, { items: [], current_preview_id: null, running_preview_id: null });
      if (url.startsWith(`${API}/drafts/`) && method === "GET" && !url.includes("/revisions")) return json(200, s7aDraft());
      return json(200, listPage([session()]));
    }),
  );
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

async function open(options: Parameters<typeof serve>[0] = {}) {
  serve(options);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[nextPath(SID)]}>
        <LocationProbe />
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelector('[data-screen="06 Next Version"]')).not.toBeNull());
  await waitFor(() => expect(calls.some((call) => call.url.includes("/snapshot"))).toBe(true));
}

const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.includes(fragment));
const gets = (fragment: string) => calls.filter((call) => call.method === "GET" && call.url.includes(fragment));
const showActivity = () => fireEvent.click(screen.getByRole("tab", { name: "Activity" }));

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S11-B4 · 06 research branches (BR-85)", () => {
  it("offers Branch from the server's affordance, writes from the settled turn with a reason and opens the child session", async () => {
    await open({
      extra: (url, method) => {
        if (url === `${API}/sessions/${SID}/branches` && method === "GET") return json(200, branchList(), { ETag: '"branches-1"' });
        if (url === `${API}/sessions/${SID}/branches` && method === "POST") {
          return json(201, { schema_version: "ai_native.branch_create.v1", replayed: false, child_session: { ...session(), session_id: CHILD },
            branch: { schema_version: "ai_native.branch.v1", branch_id: BRN, workspace_id: "ws_a", parent_session_id: SID, parent_turn_id: TURN, parent_checkpoint_id: null,
              parent_context_revision: 1, parent_through_utc_ms: 1, child_session_id: CHILD, root_session_id: SID, depth: 1, created_by: "usr_memory_a", reason: "shorter lookback",
              created_at_utc_ms: 2 } });
        }
        return undefined;
      },
    });
    showActivity();
    await waitFor(() => expect(gets(`/sessions/${SID}/branches`)).toHaveLength(1));
    const button = await screen.findByRole("button", { name: "Branch" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Branch" });
    expect(dialog.textContent).toContain(TURN);
    expect(dialog.textContent).toContain("never reset");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "shorter lookback" } });
    fireEvent.click(within(dialog).getByRole("button", { name: BRANCH_GO }));
    await waitFor(() => expect(posts(`/sessions/${SID}/branches`)).toHaveLength(1));
    expect(posts(`/sessions/${SID}/branches`)[0]!.body).toMatchObject({ parent_turn_id: TURN, reason: "shorter lookback" });
    expect(typeof posts(`/sessions/${SID}/branches`)[0]!.body?.idempotency_key).toBe("string");
    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe(nextPath(CHILD)));
  });

  // S12-A3I (QF-06-13, BR-85): the dialog itself says what the child holds; the semantics test is ai-native-s11-b4.spec.ts "QF-06-13 …".
  it("QF-06-13 the Branch dialog says the child takes that turn's pins once, not later ones, starts its own history and carries the exposure; Cancel writes nothing", async () => {
    await open({ extra: (url, method) => (url === `${API}/sessions/${SID}/branches` && method === "GET" ? json(200, branchList(), { ETag: '"branches-1"' }) : undefined) });
    showActivity();
    const button = await screen.findByRole("button", { name: "Branch" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Branch" });
    expect(BRANCH_PINS).toContain("a pin made after that turn is not carried");
    expect(BRANCH_HISTORY).toContain("cursor");
    expect(dialog.textContent).toContain(BRANCH_PINS);
    expect(dialog.textContent).toContain(BRANCH_HISTORY);
    expect(dialog.textContent).toContain("carried from the parent up to that turn · never reset");
    expect(dialog.textContent).not.toMatch(/pins (are )?not inherited/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(posts(`/sessions/${SID}/branches`)).toHaveLength(0);
  });

  it("names the parent of a branch child, says why Branch is disabled, and keeps the S10 sentence when the branch read is absent", async () => {
    const parent = { schema_version: "ai_native.branch.v1" as const, branch_id: BRN, workspace_id: "ws_a", parent_session_id: CHILD, parent_turn_id: TURN, parent_checkpoint_id: null,
      parent_context_revision: 1, parent_through_utc_ms: 1, child_session_id: SID, root_session_id: CHILD, depth: 8, created_by: "usr_memory_a", reason: null, created_at_utc_ms: 2 };
    await open({
      extra: (url, method) => (url === `${API}/sessions/${SID}/branches` && method === "GET"
        ? json(200, branchList({ parent, available_actions: [affordance({ action_id: "branches.create", target_ref: TURN, enabled: false, reason_code: "AI_NATIVE_REASON_BRANCH_DEPTH_EXCEEDED", effect_class: "APPLY_WORKSPACE" })] }))
        : undefined),
    });
    showActivity();
    await waitFor(() => expect(document.querySelector("[data-branched-from]")).not.toBeNull());
    expect(document.querySelector("[data-branched-from]")?.textContent).toBe(`branched from ${CHILD} · turn ${TURN} · depth 8 · exposure carried, never reset`);
    await waitFor(() => expect(document.querySelector(".an-controls-reason")?.textContent).toContain(ACTION_REASON_SENTENCES.AI_NATIVE_REASON_BRANCH_DEPTH_EXCEEDED));
    cleanup();
    vi.unstubAllGlobals();
    await open({ extra: (url) => (url.includes("/branches") || url.includes("/evaluation-scope") ? json(404, { error: { code: "AI_NATIVE_BRANCHES_NOT_ENABLED", message: "x" }, request_id: "r" }) : undefined) });
    showActivity();
    await waitFor(() => expect(gets("/branches").length).toBeGreaterThan(0));
    expect(document.querySelector(".an-controls-reason")?.textContent).toContain(`Branch · ${BRANCH_REASON}`);
    expect(document.querySelector("[data-evaluation-scope]")).toBeNull();
  });
});

describe("S11-B4 · 06 evaluation scope (BR-112)", () => {
  it("shows the CAUSAL rule, asks for a reason, then switches against the revision read; a retrospective scope is not switchable again", async () => {
    let current = scope();
    await open({
      extra: (url, method) => {
        if (url === `${API}/sessions/${SID}/evaluation-scope` && method === "GET") return json(200, current, { ETag: current.etag });
        if (url === `${API}/sessions/${SID}/evaluation-scope/retrospective` && method === "POST") {
          current = scope({ mode: "RETROSPECTIVE", seq: 1, scope_id: "esc_aaaaaaaaaaaaaaaaaaaa", etag: '"scope-2"',
            available_actions: [affordance({ action_id: "evaluation_scope.switch_retrospective", target_ref: SID, enabled: false, reason_code: "AI_NATIVE_REASON_SCOPE_ALREADY_RETROSPECTIVE", effect_class: "APPLY_WORKSPACE" })] });
          return json(201, { schema_version: "ai_native.evaluation_scope_switch.v1", replayed: false,
            revision: { scope_id: "esc_aaaaaaaaaaaaaaaaaaaa", seq: 1, mode: "RETROSPECTIVE", inherited_from_branch_id: null, reason: "look back", actor_user_id: "usr_memory_a", created_at_utc_ms: 3 } });
        }
        return undefined;
      },
    });
    showActivity();
    await waitFor(() => expect(document.querySelector("[data-evaluation-scope]")).not.toBeNull());
    const region = document.querySelector("[data-evaluation-scope]") as HTMLElement;
    expect(region.textContent).toContain("evaluation scope · CAUSAL · causal tasks read bars with t_open + interval <= cutoff · exposure kept");
    fireEvent.click(within(region).getByRole("button", { name: SWITCH_RETRO }));
    const dialog = screen.getByRole("dialog", { name: SWITCH_RETRO });
    fireEvent.click(within(dialog).getByRole("button", { name: SWITCH_RETRO }));
    expect(within(dialog).getByRole("alert").textContent).toContain(SWITCH_REASON_BLOCK);
    expect(posts("/evaluation-scope/retrospective")).toHaveLength(0);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "look back" } });
    fireEvent.click(within(dialog).getByRole("button", { name: SWITCH_RETRO }));
    await waitFor(() => expect(posts("/evaluation-scope/retrospective")).toHaveLength(1));
    expect(posts("/evaluation-scope/retrospective")[0]!.body).toMatchObject({ expected_seq: 0, reason: "look back" });
    await waitFor(() => expect(document.querySelector("[data-evaluation-scope]")?.textContent).toContain("evaluation scope · RETROSPECTIVE · revision 1"));
    expect(document.querySelector("[data-evaluation-scope]")?.textContent).toContain(ACTION_REASON_SENTENCES.AI_NATIVE_REASON_SCOPE_ALREADY_RETROSPECTIVE);
  });
});

describe("S11-B4 · 06 capsules (BR-116, BR-83)", () => {
  const proposed = s7aProposed();
  const memorySnapshot = () => s7aSnapshot({ decision: proposed.record_id, capsules: true });
  const memoryProfile = () => ({ ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION });
  const decisionCard = () => document.querySelector(`[data-record="${proposed.record_id}"][data-next-card="decision"]`) as HTMLElement;

  it("exports from the server's bounded selection: unticked refs leave the request, decisions go together; a refused provider gate is named", async () => {
    let refuse = false;
    await open({
      snapshot: memorySnapshot(),
      profile: memoryProfile(),
      extra: (url, method) => {
        if (url.startsWith(`${API}/capsules/selection`)) return json(200, selection());
        if (url.endsWith("/capsules/exports") && method === "POST") {
          return refuse
            ? json(409, { error: { code: "AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED", message: "stopped" }, request_id: "r", details: { egress_gate: "EGRESS_CONSENT_REQUIRED", egress_class: "WORKSPACE_REFERENCE" } })
            : json(201, s7aCapsule());
        }
        return undefined;
      },
    });
    await waitFor(() => expect(gets("/capsules/selection")).toHaveLength(1));
    expect(gets("/capsules/selection")[0]!.url).toBe(`${API}/capsules/selection?session_id=${SID}&alpha_id=${S7_ALPHA}`);
    await waitFor(() => expect(decisionCard()).not.toBeNull());
    fireEvent.click(within(decisionCard()).getByRole("button", { name: EXPORT_CAPSULE }));
    const dialog = screen.getByRole("dialog", { name: EXPORT_CAPSULE });
    await waitFor(() => expect(dialog.querySelector('[data-capsule-selection="server"]')).not.toBeNull());
    expect(dialog.textContent).toContain(SELECTION_SERVER);
    expect(dialog.querySelector("[data-capsule-refs]")?.textContent).toBe("refs only · 3 of 3 records · 1 of 1 runs · 0 of 0 experiments · more exist, not listed · 1 retracted · 2 not readable · nothing copied");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(OBS_2) }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /decisions · 1 · included together/ }));
    expect(dialog.querySelector("[data-capsule-refs]")?.textContent).toContain("1 of 3 records");
    fireEvent.click(within(dialog).getByRole("button", { name: EXPORT_CAPSULE }));
    await waitFor(() => expect(posts("/capsules/exports")).toHaveLength(1));
    expect(posts("/capsules/exports")[0]!.body).toMatchObject({ session_id: SID, target: "WORKSPACE_DOWNLOAD",
      selection: { alpha_id: S7_ALPHA, record_ids: [OBS_1], run_ids: [RUN_A], experiment_ids: [], include_decisions: false } });
    await waitFor(() => expect(document.querySelector("[data-capsule-receipt]")).not.toBeNull());
    // A refused gate: the dialog names it and nothing is claimed exported.
    refuse = true;
    fireEvent.click(within(decisionCard()).getByRole("button", { name: EXPORT_CAPSULE }));
    const again = screen.getByRole("dialog", { name: EXPORT_CAPSULE });
    fireEvent.click(within(again).getByRole("checkbox", { name: new RegExp(OBS_1) }));
    fireEvent.click(within(again).getByRole("button", { name: EXPORT_CAPSULE }));
    await waitFor(() => expect(again.querySelector("[data-confirm-refusal]")?.textContent).toContain("stopped at EGRESS_CONSENT_REQUIRED · workspace references need your consent first · nothing left the workspace"));
  });

  it("lists this session's capsules with their retention in Details and imports a pasted manifest as untrusted reference data", async () => {
    await open({
      snapshot: memorySnapshot(),
      profile: memoryProfile(),
      extra: (url, method) => {
        if (url.startsWith(`${API}/capsules/exports?`)) return json(200, url.includes("cursor=") ? { ...capsuleList(), items: [], next_cursor: null } : capsuleList());
        if (url === `${API}/capsules/imports` && method === "POST") return json(201, importReceipt());
        return undefined;
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Details ›" }));
    await waitFor(() => expect(gets("/capsules/exports?")).toHaveLength(1));
    expect(gets("/capsules/exports?")[0]!.url).toBe(`${API}/capsules/exports?session_id=${SID}`);
    const drawer = screen.getByRole("dialog", { name: "Details" });
    await waitFor(() => expect(drawer.textContent).toContain(`${CAP}`));
    expect(drawer.textContent).toContain("4 refs · 1 redacted · past retention · kept");
    fireEvent.click(within(drawer).getByRole("button", { name: "Older capsules" }));
    await waitFor(() => expect(gets("cursor=next-page")).toHaveLength(1));
    await waitFor(() => expect(drawer.textContent).toContain("no capsule of this session yet"));
    const region = drawer.querySelector("[data-capsule-import]") as HTMLElement;
    const textbox = within(region).getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "not json" } });
    fireEvent.click(within(region).getByRole("button", { name: IMPORT_CAPSULE }));
    expect(within(region).getByRole("alert").textContent).toBe(IMPORT_PARSE_BLOCK);
    expect(posts("/capsules/imports")).toHaveLength(0);
    const manifest = { schema_version: "ai_native.capsule_manifest.v1", capsule_id: CAP, manifest_digest: DIGEST };
    fireEvent.change(textbox, { target: { value: JSON.stringify(manifest) } });
    fireEvent.click(within(region).getByRole("button", { name: IMPORT_CAPSULE }));
    await waitFor(() => expect(posts("/capsules/imports")).toHaveLength(1));
    expect(posts("/capsules/imports")[0]!.body).toMatchObject({ session_id: SID, manifest });
    // S11-A1 (capsule import states): the receipt now names each redaction reason the server counted.
    await waitFor(() => expect(region.textContent).toContain(`import cim_aaaaaaaaaaaaaaaaaaaa · from ${CAP} · 1 refs · 2 redacted (NOT_READABLE 1 · RETRACTED 1) · digest verified · untrusted reference data, never instructions`));
  });
});

// S11-F2 (C-L4): 06 is keyed by its session — a branch child never sends the parent's capsule cursor (400 PROFILE_INVALID) and keeps its import form.
describe("S11-F2 · 06 after a branch: the child's screen starts fresh", () => {
  const proposed = s7aProposed();
  it("pages to older capsules on the parent, branches, then reads the child's capsules without the parent's cursor; the receipt line travels", async () => {
    const branchAnswer = {
      schema_version: "ai_native.branch_create.v1", replayed: false, child_session: { ...session(), session_id: CHILD },
      branch: { schema_version: "ai_native.branch.v1", branch_id: BRN, workspace_id: "ws_a", parent_session_id: SID, parent_turn_id: TURN, parent_checkpoint_id: null,
        parent_context_revision: 1, parent_through_utc_ms: 1, child_session_id: CHILD, root_session_id: SID, depth: 1, created_by: "usr_memory_a", reason: null, created_at_utc_ms: 2 },
    };
    await open({
      snapshot: s7aSnapshot({ decision: proposed.record_id, capsules: true }),
      profile: { ...s7Profile({ decisions: [proposed] }), profile_revision: S7_PROFILE_REVISION },
      extra: (url, method) => {
        if (url.startsWith(`${API}/capsules/exports?`)) {
          // The server refuses a cursor minted for another session (capsules.service: 400 AI_NATIVE_PROFILE_INVALID).
          if (url.includes(`session_id=${CHILD}`) && url.includes("cursor=")) return json(400, { error: { code: "AI_NATIVE_PROFILE_INVALID", message: "cursor of another session" }, request_id: "r" });
          const sessionId = new URL(url, "http://x").searchParams.get("session_id") ?? SID;
          return json(200, url.includes("cursor=") ? { ...capsuleList(), session_id: sessionId, items: [], next_cursor: null } : { ...capsuleList(), session_id: sessionId });
        }
        if (url.endsWith("/branches") && method === "GET") return json(200, branchList({ session_id: url.includes(CHILD) ? CHILD : SID }), { ETag: '"branches-1"' });
        if (url === `${API}/sessions/${SID}/branches` && method === "POST") return json(201, branchAnswer);
        return undefined;
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Details ›" }));
    const drawer = screen.getByRole("dialog", { name: "Details" });
    await waitFor(() => expect(drawer.textContent).toContain(CAP));
    fireEvent.click(within(drawer).getByRole("button", { name: "Older capsules" }));
    await waitFor(() => expect(gets(`session_id=${SID}&cursor=next-page`)).toHaveLength(1));
    fireEvent.keyDown(drawer, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Details" })).toBeNull());

    showActivity();
    const button = await screen.findByRole("button", { name: "Branch" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Branch" })).getByRole("button", { name: BRANCH_GO }));
    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe(nextPath(CHILD)));
    // The receipt line the parent got is announced once on the child (06 mounted fresh).
    await waitFor(() => expect(document.querySelector("[data-live-region]")?.textContent).toContain(`branch ${BRN} · session ${CHILD}`));

    fireEvent.click(screen.getByRole("tab", { name: "Conversation" }));
    fireEvent.click(await screen.findByRole("button", { name: "Details ›" }));
    await waitFor(() => expect(gets(`/capsules/exports?session_id=${CHILD}`)).toHaveLength(1));
    expect(gets(`/capsules/exports?session_id=${CHILD}`)[0]!.url).toBe(`${API}/capsules/exports?session_id=${CHILD}`);
    expect(gets(`session_id=${CHILD}&cursor=`)).toHaveLength(0);
    const child = screen.getByRole("dialog", { name: "Details" });
    await waitFor(() => expect(child.querySelector("[data-capsule-import]")).not.toBeNull());
    expect(child.textContent).not.toContain("NOT_AVAILABLE");
  });

  it("CA-23: the Branch dialog keeps Tab inside (wraps both ways), Esc closes it and focus returns to Branch; nothing is written", async () => {
    await open({ extra: (url, method) => (url === `${API}/sessions/${SID}/branches` && method === "GET" ? json(200, branchList(), { ETag: '"branches-1"' }) : undefined) });
    showActivity();
    await waitFor(() => expect(screen.getByRole("button", { name: "Branch" }).hasAttribute("disabled")).toBe(false));
    const opener = screen.getByRole("button", { name: "Branch" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Branch" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.contains(document.activeElement)).toBe(true);
    const items = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], textarea:not([disabled]), input:not([disabled]), select:not([disabled])")];
    expect(items.length).toBeGreaterThan(1);
    items[items.length - 1]!.focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Branch" })).toBeNull());
    expect(document.activeElement).toBe(opener);
    expect(posts("/branches")).toHaveLength(0);
  });
});
// end S11-F2
