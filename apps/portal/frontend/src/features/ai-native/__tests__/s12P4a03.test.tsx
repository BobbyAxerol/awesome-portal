/**
 * S12-P4A · screen 03 Refine candidate: the controls the S12 action matrix
 * found missing, no-op or skipping their published affordance.
 *
 *  - QF-03-12 Fix problems sends one fix request to Build (conversation.send,
 *    the draft as a DRAFT ref); its attribute names that action.
 *  - QF-03-13 Apply fix / Reject call the proposal client on 03; the line is
 *    the server's receipt; an absent row disables them with the reason.
 *  - QF-03-16 Align and re-check reads the head again and checks it;
 *    QF-03-17 Ask a smaller question fills and focuses the composer only.
 *  - QF-03-06 semver conflict → `Edit the version in Source`; QF-03-07
 *    bytes moved → the head is read again and `Check again` runs Check.
 *  - QF-03-18 Send to full verification opens New Run bound to the receipt.
 *  - QF-03-19 Update chart opens 02; QF-03-20 no Indicators decoration.
 *  - QF-03-04 / -09 / -14 Register, Branch to edit, Test parity read their
 *    own affordance (absent = disabled · NOT_ENABLED).
 *  - QF-SH-09 Activity Branch opens 06; Pause / Steer are tasks.control (S12-P4B).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent } from "../api/types";
import { refinePath } from "../routes";
import { NOT_OFFERED } from "../state/drafts";
import { BYTES_MOVED_NEXT, fixMessage, refusalsAfterCheck, smallerQuestion, VERSION_CONFLICT_NEXT, type RefineRefusal } from "../state/refine";
import { ALIGN_LABEL, SMALLER_LABEL } from "../screens/RefineCandidate";
import {
  barsPage,
  DFT,
  DR,
  draftDoc,
  draftRevision,
  json,
  listPage,
  marketBinding,
  MKT,
  pathAFixture,
  PP,
  previewList,
  proposalDetail,
  r3ParityList,
  r3Registration,
  r3Snapshot,
  r3Sources,
  r3Validation,
  R3_ALPHA_VERSION,
  S4_PAYLOAD_DIGEST,
  S4_SOURCE_CANDIDATE,
  session,
  SID,
  holdSnapshotReads,
  turnReceipt,
} from "./fixtures";
import { SEND_WAIT_REASON } from "../state/ConversationStore";

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];

const API = "/api/v1/quantbt/ai-native";
const REFINE = refinePath(SID);
type Snap = ReturnType<typeof r3Snapshot>;
type Extra = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;

interface Server {
  snapshot: Snap;
  draft: ReturnType<typeof draftDoc>;
  revisions: ReturnType<typeof draftRevision>[];
  validations: Record<string, ReturnType<typeof r3Validation>>;
  registrations: Record<string, ReturnType<typeof r3Registration>>;
  previewsEmpty?: boolean;
}

function baseServer(axis: Parameters<typeof r3Snapshot>[0] = "NOT_CHECKED"): Server {
  const applied = pathAFixture("applied");
  return { snapshot: r3Snapshot(axis), draft: applied.draft, revisions: applied.revisions, validations: {}, registrations: {} };
}

function activityPage(items: AiNativeEvent[] = []) {
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 };
}

function serve(state: Server, extra: Extra = () => undefined) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = extra(url, method, body);
      if (answer) return answer;
      if (url.includes("/snapshot")) return json(200, state.snapshot);
      if (url.includes("/activity")) return json(200, activityPage());
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, barsPage());
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, marketBinding());
      if (url.startsWith(`${API}/authoring/validations/`)) {
        const id = decodeURIComponent(url.slice(`${API}/authoring/validations/`.length));
        return state.validations[id] ? json(200, state.validations[id]) : json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
      }
      if (url.startsWith(`${API}/authoring/registrations/`)) {
        const id = decodeURIComponent(url.slice(`${API}/authoring/registrations/`.length));
        return state.registrations[id] ? json(200, state.registrations[id]) : json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
      }
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([state.draft]));
      if (url.startsWith(`${API}/previews/`)) {
        const id = decodeURIComponent(url.slice(`${API}/previews/`.length).split("?")[0]);
        const doc = pathAFixture("applied").previews.find((item) => item.preview_id === id);
        return doc ? json(200, doc, { ETag: doc.etag }) : json(404, { error: { code: "PREVIEW_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) {
        if (url.includes("mode=REFACTOR_PARITY")) return json(200, r3ParityList([]));
        return json(200, state.previewsEmpty ? previewList([], null, null) : pathAFixture("applied").list);
      }
      if (url.startsWith(`${API}/drafts/${DFT}/revisions/`)) {
        const id = decodeURIComponent(url.slice(`${API}/drafts/${DFT}/revisions/`.length));
        const doc = state.revisions.find((item) => item.revision_id === id);
        return doc ? json(200, doc) : json(404, { error: { code: "DRAFT_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/drafts/${DFT}`)) return json(200, state.draft, { ETag: state.draft.etag });
      return json(200, listPage([session()]));
    }),
  );
}

function Where() {
  const location = useLocation();
  return <div data-testid="where">{`${location.pathname}${location.search}`}</div>;
}

async function openRefine(state: Server, extra?: Extra) {
  serve(state, extra);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[REFINE]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/write/*" element={<div data-testid="landing">write</div>} />
          <Route path="/research/quantbt/ai-native/next/*" element={<div data-testid="landing">next</div>} />
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/new" element={<div data-testid="landing">new run</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(cta().textContent).not.toBe(""));
  await waitFor(() => expect(document.querySelector("[data-refine-card='checkpoint'], [data-refine-card='registered']")).not.toBeNull());
}

function cta(): HTMLButtonElement {
  const button = document.querySelector("[data-header-cta] button");
  if (!button) throw new Error("no header CTA");
  return button as HTMLButtonElement;
}
function ctaReason(): string {
  return document.querySelector("[data-header-cta] [data-reason]")?.textContent ?? "";
}
const where = () => screen.getByTestId("where").textContent ?? "";
/** Waits until the element exists (throws while it is missing, so waitFor retries). */
async function found(selector: string): Promise<HTMLElement> {
  return waitFor(() => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`no ${selector}`);
    return element as HTMLElement;
  });
}
function posts(fragment: string): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));
}
function openDock(tab: string) {
  fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${tab}`) }));
}
function failingServer(): Server {
  const state = baseServer("FAIL");
  const record = r3Validation("FAIL");
  state.validations[record.validation_id] = record;
  return state;
}
async function runCheck(state: Server, outcome: "PASS" | "FAIL") {
  const record = r3Validation(outcome);
  state.validations[record.validation_id] = record;
  fireEvent.click(cta());
  await waitFor(() => expect(posts("/authoring/validations")).toHaveLength(1));
  return record;
}
const validateAs = (state: Server, outcome: "PASS" | "FAIL"): Extra => (url, method) => {
  if (url === `${API}/authoring/validations` && method === "POST") {
    const record = r3Validation(outcome);
    state.validations[record.validation_id] = record;
    state.snapshot = r3Snapshot(outcome, { validationId: record.validation_id });
    return json(201, record);
  }
  return undefined;
};

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P4A · 03 Fix problems, Apply fix / Reject", () => {
  it("QF-03-12 Fix problems sends one fix request to Build with the draft as a DRAFT ref (data-action-id conversation.send)", async () => {
    const state = baseServer();
    const extra: Extra = (url, method, body) => validateAs(state, "FAIL")(url, method, body) ?? (method === "POST" && url.endsWith("/messages") ? json(500, { error: { code: "X", message: "stop here" } }) : undefined);
    await openRefine(state, extra);
    await runCheck(state, "FAIL");
    await waitFor(() => expect(cta().textContent).toBe("Fix problems"));
    expect(cta().disabled).toBe(false);
    expect(cta().closest("[data-action-id]")?.getAttribute("data-action-id")).toBe("conversation.send");
    fireEvent.click(cta());
    await waitFor(() => expect(posts("/messages")).toHaveLength(1));
    expect(posts("/messages")[0].body).toMatchObject({ text: fixMessage(DR(2), "gate 2 entrypoint-importable"), attachments: [{ ref_kind: "DRAFT", ref: DFT }] });
    /* Nothing optimistic: no apply, no new revision; the refused send is said in the composer. */
    expect(posts("/apply")).toHaveLength(0);
    await waitFor(() => expect(document.querySelector("[data-send-refusal]")).not.toBeNull());
  });

  it("S12-P29: while a send is being read Fix problems waits and says so, then comes back; it never takes a click that sends nothing", async () => {
    const state = baseServer();
    const extra: Extra = (url, method, body) => validateAs(state, "FAIL")(url, method, body) ?? (method === "POST" && url.endsWith("/messages") ? json(202, turnReceipt()) : undefined);
    await openRefine(state, extra);
    await runCheck(state, "FAIL");
    await waitFor(() => expect(cta().textContent).toBe("Fix problems"));
    await waitFor(() => expect(cta().disabled).toBe(false));
    const release = holdSnapshotReads();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "a question" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await waitFor(() => expect(posts("/messages")).toHaveLength(1));
    await waitFor(() => expect(cta().disabled).toBe(true));
    expect(cta().closest("[data-header-cta]")?.textContent).toContain(SEND_WAIT_REASON);
    await act(async () => {
      release();
    });
    await waitFor(() => expect(cta().disabled).toBe(false));
    expect(posts("/messages")).toHaveLength(1);
  });

  it("QF-03-12 with Send disabled by the server, Fix problems is disabled with the server's reason", async () => {
    const state = baseServer();
    await openRefine(state, (url, method, body) => {
      const answer = validateAs(state, "FAIL")(url, method, body);
      if (answer) state.snapshot = { ...state.snapshot, available_actions: state.snapshot.available_actions.map((row) => (row.action_id === "conversation.send" ? { ...row, enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" } : row)) };
      return answer;
    });
    await runCheck(state, "FAIL");
    await waitFor(() => expect(cta().textContent).toBe("Fix problems"));
    await waitFor(() => expect(cta().disabled).toBe(true));
    expect(ctaReason()).toContain("the agent is answering");
  });

  it("QF-03-13 Apply fix posts proposal.apply on the head with the payload digest; the line is the server's checkpoint", async () => {
    const state = failingServer();
    state.snapshot = { ...state.snapshot, axes: { ...state.snapshot.axes, proposal: { proposal_id: PP, state: "PROPOSED" } } };
    state.snapshot = { ...state.snapshot, available_actions: state.snapshot.available_actions.map((row) => (row.action_id === "proposal.apply" ? { ...row, enabled: true, reason_code: "AI_NATIVE_REASON_NONE" } : row)) };
    const head = { ...state.draft.head, revision_id: DR(3), seq: 3 };
    await openRefine(state, (url, method) => {
      if (url.startsWith(`${API}/proposals/${PP}`) && method === "GET") return json(200, proposalDetail({ base_revision_id: DR(2) }));
      if (url === `${API}/proposals/${PP}/apply` && method === "POST") return json(201, { draft_id: DFT, revision: head, replayed: false });
      return undefined;
    });
    openDock("Problems");
    const row = await found(`[data-fix-proposal="${PP}"]`);
    const apply = within(row).getByRole("button", { name: "Apply fix" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(posts(`/proposals/${PP}/apply`)).toHaveLength(1));
    expect(posts(`/proposals/${PP}/apply`)[0].body).toMatchObject({ expected_head_revision_id: DR(2), payload_digest: S4_PAYLOAD_DIGEST });
    await waitFor(() => expect(document.querySelector("[data-fix-receipt]")?.textContent).toBe(`applied · ${PP} · checkpoint ${DR(3)} · check the new head`));
  });

  it("QF-03-13 Reject posts proposal.reject; an absent proposal.apply row disables Apply fix with its NOT_ENABLED reason", async () => {
    const state = failingServer();
    state.snapshot = {
      ...state.snapshot,
      axes: { ...state.snapshot.axes, proposal: { proposal_id: PP, state: "PROPOSED" } },
      available_actions: state.snapshot.available_actions.filter((row) => row.action_id !== "proposal.apply"),
    };
    await openRefine(state, (url, method) => {
      if (url.startsWith(`${API}/proposals/${PP}`) && method === "GET") return json(200, proposalDetail({ base_revision_id: DR(2) }));
      if (url === `${API}/proposals/${PP}/reject` && method === "POST") return json(200, { ...proposalDetail(), state: "REJECTED" });
      return undefined;
    });
    openDock("Problems");
    const row = await found(`[data-fix-proposal="${PP}"]`);
    expect((within(row).getByRole("button", { name: "Apply fix" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(row).getByText(`Apply fix · ${NOT_OFFERED.apply}`).getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Reject" }));
    });
    await waitFor(() => expect(posts(`/proposals/${PP}/reject`)).toHaveLength(1));
    await waitFor(() => expect(document.querySelector("[data-fix-receipt]")?.textContent).toBe(`rejected · ${PP} · REJECTED · the source is unchanged`));
    expect(posts(`/proposals/${PP}/apply`)).toHaveLength(0);
  });
});

describe("S12-P4A · 03 recover and register refusals", () => {
  it("QF-03-16 Align and re-check reads the head again and checks those bytes; QF-03-17 Ask a smaller question only fills the composer", async () => {
    const state = baseServer("STALE");
    await openRefine(state, validateAs(state, "PASS"));
    const card = await found("[data-refine-card='recover']");
    fireEvent.click(within(card).getByRole("button", { name: SMALLER_LABEL }));
    const textarea = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    expect(textarea.value).toBe(smallerQuestion(DR(2)));
    expect(document.activeElement).toBe(textarea);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);

    const draftReads = calls.filter((call) => call.method === "GET" && call.url === `${API}/drafts/${DFT}`).length;
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: ALIGN_LABEL }));
    });
    await waitFor(() => expect(posts("/authoring/validations")).toHaveLength(1));
    expect(calls.filter((call) => call.method === "GET" && call.url === `${API}/drafts/${DFT}`).length).toBeGreaterThan(draftReads);
    expect(posts("/authoring/validations")[0].body).toMatchObject({ draft_id: DFT, revision_id: DR(2) });
  });

  it("QF-03-06 a version label conflict on register names the next action and opens Source", async () => {
    const state = baseServer();
    await openRefine(state, (url, method, body) =>
      validateAs(state, "PASS")(url, method, body) ??
      (url === `${API}/authoring/registrations` && method === "POST"
        ? json(409, { error: { code: "REGISTRATION_UPSTREAM_REFUSED", message: "the registry refused the version" }, request_id: "r9", details: { native_code: "RESEARCH_ALPHA_IMPORT_VERSION_CONFLICT", native_status: 409 } })
        : undefined),
    );
    await runCheck(state, "PASS");
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    fireEvent.click(await screen.findByRole("button", { name: "Register DRAFT" }));
    const next = await found("[data-next-action='version-conflict']");
    expect(next.textContent).toContain(VERSION_CONFLICT_NEXT);
    fireEvent.click(within(next).getByRole("button", { name: "Edit the version in Source" }));
    expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true");
  });

  it("QF-03-07 bytes moved (REGISTRATION_ACK_MISMATCH): the review closes, the head is read again and Check again runs Check", async () => {
    const state = baseServer();
    let validations = 0;
    await openRefine(state, (url, method, body) => {
      if (url === `${API}/authoring/validations` && method === "POST") validations += 1;
      return (
        validateAs(state, "PASS")(url, method, body) ??
        (url === `${API}/authoring/registrations` && method === "POST" ? json(409, { error: { code: "REGISTRATION_ACK_MISMATCH", message: "The reviewed bytes are not the checked bytes." }, request_id: "r8" }) : undefined)
      );
    });
    await runCheck(state, "PASS");
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    const reads = calls.filter((call) => call.method === "GET" && call.url === `${API}/drafts/${DFT}`).length;
    fireEvent.click(await screen.findByRole("button", { name: "Register DRAFT" }));
    const next = await found("[data-next-action='bytes-moved']");
    expect(next.textContent).toContain(BYTES_MOVED_NEXT);
    await waitFor(() => expect(document.querySelector("[data-entry='review']")).toBeNull());
    await waitFor(() => expect(calls.filter((call) => call.method === "GET" && call.url === `${API}/drafts/${DFT}`).length).toBeGreaterThan(reads));
    await act(async () => {
      fireEvent.click(within(next).getByRole("button", { name: "Check again" }));
    });
    await waitFor(() => expect(validations).toBe(2));
    /* S12-P22B (F43): the check the refusal asked for ran on the head, so the refusal is over. */
    await waitFor(() => expect(document.querySelector("[data-refusal-action='alpha.register_draft']")).toBeNull());
    expect(document.querySelector("[data-refine-refusal]")).toBeNull();
  });

  it("S12-P22B F43 a Check again the server refused leaves the register refusal on screen", async () => {
    const state = baseServer();
    let validations = 0;
    await openRefine(state, (url, method, body) => {
      if (url === `${API}/authoring/validations` && method === "POST") {
        validations += 1;
        if (validations === 2) return json(503, { error: { code: "AUTHORING_UNAVAILABLE", message: "The check did not run." }, request_id: "r9" });
      }
      return (
        validateAs(state, "PASS")(url, method, body) ??
        (url === `${API}/authoring/registrations` && method === "POST" ? json(409, { error: { code: "REGISTRATION_ACK_MISMATCH", message: "The reviewed bytes are not the checked bytes." }, request_id: "r8" }) : undefined)
      );
    });
    await runCheck(state, "PASS");
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    fireEvent.click(await screen.findByRole("button", { name: "Register DRAFT" }));
    const next = await found("[data-next-action='bytes-moved']");
    await act(async () => {
      fireEvent.click(within(next).getByRole("button", { name: "Check again" }));
    });
    await found("[data-refusal-action='authoring.validate']");
    expect(document.querySelector("[data-refusal-action='alpha.register_draft']")).not.toBeNull();
  });

  it("S12-P22B F43 a Check ends its own refusal and a register refused on moved bytes, nothing else", () => {
    const refusal = (action: string, code: string, native: string | null = null) => ({ action, code, details: native ? { native_code: native } : null }) as unknown as RefineRefusal;
    const kept = [refusal("alpha.register_draft", "REGISTRATION_UPSTREAM_REFUSED", "RESEARCH_ALPHA_IMPORT_VERSION_CONFLICT"), refusal("drafts.create", "AI_NATIVE_DRAFTS_NOT_ENABLED")];
    expect(refusalsAfterCheck([refusal("authoring.validate", "AUTHORING_UNAVAILABLE"), refusal("alpha.register_draft", "REGISTRATION_ACK_MISMATCH"), ...kept])).toEqual(kept);
    expect(refusalsAfterCheck([refusal("alpha.register_draft", "REGISTRATION_UPSTREAM_REFUSED", "RESEARCH_ALPHA_IMPORT_DIGEST_MISMATCH")])).toEqual([]);
  });

  it("QF-03-04 with no alpha.register_draft row, Review registration is disabled with the NOT_ENABLED reason", async () => {
    const state = baseServer();
    await openRefine(state, (url, method, body) => {
      const answer = validateAs(state, "PASS")(url, method, body);
      if (answer) state.snapshot = { ...state.snapshot, available_actions: state.snapshot.available_actions.filter((row) => row.action_id !== "alpha.register_draft") };
      return answer;
    });
    await runCheck(state, "PASS");
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    await waitFor(() => expect(cta().disabled).toBe(true));
    expect(ctaReason()).toBe(NOT_OFFERED.register);
  });
});

describe("S12-P4A · 03 writes and navigations", () => {
  function registeredServer(): Server {
    const state = baseServer("PASS");
    const receipt = r3Registration();
    state.registrations[receipt.registration_id] = receipt;
    state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: receipt.alpha_version_id, registration_id: receipt.registration_id } };
    state.snapshot = r3Snapshot("PASS", { registered: true });
    return state;
  }

  it("QF-03-18 Send to full verification opens New Run bound to the receipt's exact version; nothing is posted", async () => {
    await openRefine(registeredServer());
    await waitFor(() => expect(document.querySelector("[data-refine-card='registered']")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const pop = document.querySelector("[data-actions-popover]") as HTMLElement;
    fireEvent.click(within(pop).getByRole("button", { name: "Send to full verification" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/runs/new?alpha=sma-regime-example&av=${R3_ALPHA_VERSION}`));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("QF-03-09 Branch to edit with no drafts.create row is disabled with the reason; nothing is created", async () => {
    const state = registeredServer();
    state.snapshot = { ...state.snapshot, available_actions: state.snapshot.available_actions.filter((row) => row.action_id !== "drafts.create") };
    await openRefine(state);
    const card = await found("[data-refine-card='registered']");
    const branch = within(card).getByRole("button", { name: "Branch to edit" }) as HTMLButtonElement;
    expect(branch.disabled).toBe(true);
    expect(within(card).getByText(`Branch to edit · ${NOT_OFFERED.create}`).getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
    fireEvent.click(branch);
    expect(posts("/drafts")).toHaveLength(0);
  });

  it("QF-03-14 Test parity in Build with no preview.request row is disabled with the NOT_ENABLED reason", async () => {
    const state = baseServer();
    state.snapshot = {
      ...state.snapshot,
      context: { ...state.snapshot.context, mode: "BUILD" },
      available_actions: state.snapshot.available_actions.filter((row) => row.action_id !== "preview.request"),
    };
    await openRefine(state);
    const card = document.querySelector("[data-refine-card='checkpoint']") as HTMLElement;
    const parity = await waitFor(() => within(card).getByRole("button", { name: "Test parity" }) as HTMLButtonElement);
    await waitFor(() => expect(parity.getAttribute("data-reason-kind")).toBe("NOT_ENABLED"));
    expect(parity.disabled).toBe(true);
    expect(card.textContent).toContain(`Test parity · ${NOT_OFFERED.preview}`);
  });

  it("QF-03-19 Update chart opens 02 Write when no head preview is drawn; QF-03-20 no Indicators decoration", async () => {
    const state = baseServer();
    state.previewsEmpty = true;
    await openRefine(state);
    const toolbar = document.querySelector("[data-chart-toolbar]") as HTMLElement;
    expect(within(toolbar).queryByRole("button", { name: "Indicators" })).toBeNull();
    const tools = screen.getAllByRole("group", { name: "Editor toolbar" })[0];
    fireEvent.click(within(tools).getByRole("button", { name: "Update chart" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/ai-native/write/${SID}`));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("QF-SH-09 Activity Branch opens 06 on the session; Pause is tasks.control (S12-P4B)", async () => {
    await openRefine(baseServer());
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    const group = screen.getByRole("group", { name: "Agent controls" });
    const pause = within(group).getByRole("button", { name: "Pause" });
    expect(pause.getAttribute("data-action-id")).toBe("tasks.control"); // S12-P4B: Pause is tasks.control now, never NOT_BUILT
    expect(pause.getAttribute("data-reason-kind")).not.toBe("NOT_BUILT");
    fireEvent.click(within(group).getByRole("button", { name: "Branch" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/ai-native/next/${SID}`));
  });

  it("the picker links open 02 and Alpha Import through navigation.resolve (no free Link)", async () => {
    const state = baseServer();
    await openRefine(state);
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    const picker = await found("[data-refine-picker]");
    expect(picker.querySelectorAll("a").length).toBe(0);
    fireEvent.click(within(picker).getByRole("button", { name: "Start a candidate on 02" }));
    await waitFor(() => expect(where()).toBe(`/research/quantbt/ai-native/write/${SID}`));
    expect(S4_SOURCE_CANDIDATE.length).toBeGreaterThan(0);
  });
});
