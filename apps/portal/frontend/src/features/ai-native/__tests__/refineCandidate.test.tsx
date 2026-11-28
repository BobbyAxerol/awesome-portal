/**
 * S4-A2 · screen 03 Refine candidate: the business states of spec 03 §4 / §9
 * as server payloads (clean → Check → PASS → review → Register DRAFT →
 * registered; FAIL at gate 2 with five SKIPPED from the receipt; STALE after
 * the head moves; EXPIRED → re-check the same bytes; bytes already
 * registered; no source with the inline picker; E2 refactor parity), the
 * acknowledged digest on Register, one idempotency key per Register intent,
 * native codes verbatim, `Prepare experiment` disabled with its reason, and
 * the text guards (no gate total without a receipt, no performance words).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AiNativeModule } from "../AiNativeModule";
import { changeSource, sourceReadOnly } from "./sourceEditorTestUtils";
import { AI_NATIVE_COPY, retryHint, toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { AiNativeEvent } from "../api/types";
import { refinePath, resolveNavigationTarget } from "../routes";
import {
  CONFIRM_IN_CARD,
  ctaModel,
  EXPIRED_NOTE,
  gateCounts,
  gateLine,
  parityModel,
  PREPARE_REASON,
  refineView,
  REGISTER_TITLE,
  reviewTitle,
  utcTime,
} from "../state/refine";
import {
  AGENT_TRN,
  ATT,
  barsPage,
  DFT,
  DR,
  draftDoc,
  draftRevision,
  ev,
  json,
  listPage,
  marketBinding,
  MKT,
  pathAFixture,
  PV,
  r3Parity,
  r3ParityList,
  r3Registration,
  r3Snapshot,
  r3Sources,
  r3Validation,
  R3_ALPHA_VERSION,
  R3_EXPIRES,
  R3_FAIL_MESSAGE,
  R3_GATE_RECEIPT,
  R3_VAL,
  R3_VT,
  S4_SOURCE_CANDIDATE,
  session,
  sha,
  SID,
} from "./fixtures";
import { contractDoc, latestDoc, NOTIONAL, rangeParameter, userSelected } from "./s11B1Fixtures"; // S11-B1
// S11-F2 (A 3.4 / CA-10)
import { useLocation } from "react-router-dom";
import { reasonText } from "../state/axes";
import { affordance, analysisDoc, AN_STUDY } from "./fixtures";
// end S11-F2

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];

const API = "/api/v1/quantbt/ai-native";
const REFINE = refinePath(SID);
const EDITED = `${S4_SOURCE_CANDIDATE}# edited after the check\n`;
const CHILD = `dft_${"a".repeat(19)}z`;

type Body = Record<string, unknown> | undefined;

interface Server {
  snapshot: ReturnType<typeof r3Snapshot>;
  draft: ReturnType<typeof draftDoc>;
  revisions: ReturnType<typeof draftRevision>[];
  validations: Record<string, ReturnType<typeof r3Validation>>;
  registrations: Record<string, ReturnType<typeof r3Registration>>;
  parity: ReturnType<typeof r3Parity>[];
  onValidate: (body: Body) => Response;
  onRegister: (body: Body) => Response;
  onPreview: (body: Body) => Response;
  onDraftCreate: (body: Body) => Response;
  onSave: (body: Body) => Response;
  onSources?: (url: string) => Response;
  draftRead?: () => Response | undefined;
  activity?: AiNativeEvent[]; // S10-A1 (F7-19)
  created: ReturnType<typeof draftDoc>[];
}

let server: Server;

function activityPage(items: AiNativeEvent[] = []) {
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 };
}

function baseServer(axis: Parameters<typeof r3Snapshot>[0] = "NOT_CHECKED"): Server {
  const applied = pathAFixture("applied");
  const state: Server = {
    snapshot: r3Snapshot(axis),
    draft: applied.draft,
    revisions: applied.revisions,
    validations: {},
    registrations: {},
    parity: [],
    onValidate: () => {
      const record = r3Validation("PASS");
      state.validations[record.validation_id] = record;
      state.snapshot = r3Snapshot("PASS", { validationId: record.validation_id });
      return json(201, record);
    },
    onRegister: () => {
      const receipt = r3Registration();
      state.registrations[receipt.registration_id] = receipt;
      state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: receipt.alpha_version_id, registration_id: receipt.registration_id } };
      state.snapshot = r3Snapshot("PASS", { registered: true });
      return json(201, receipt);
    },
    onPreview: () => {
      const parity = r3Parity();
      state.parity = [parity];
      return json(202, parity);
    },
    created: [],
    onDraftCreate: (body) => {
      const child = draftDoc(draftRevision({ revision_id: DR(9), seq: 1, kind: "CREATE", parent_revision_id: (body?.origin as { parent_revision_id?: string })?.parent_revision_id ?? null }, S4_SOURCE_CANDIDATE), {
        draft_id: CHILD,
      });
      state.created.push(child);
      return json(201, child);
    },
    onSave: (body) => {
      const dr3 = draftRevision({ revision_id: DR(3), seq: 3, kind: "SAVE", parent_revision_id: DR(2), author: "USER", created_at_utc_ms: 1760000650000 }, String(body?.source_text ?? EDITED));
      const { source_text: _t, plot_binding: _p, ...head } = dr3;
      state.revisions = [...state.revisions, dr3];
      state.draft = { ...state.draft, head, etag: `"draft-${DR(3)}"` };
      state.snapshot = r3Snapshot("STALE", { head });
      return json(201, { draft_id: DFT, revision: head, replayed: false });
    },
  };
  return state;
}

function serve(state: Server) {
  server = state;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const s = server;
      if (url.includes("/snapshot")) return json(200, s.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(s.activity ?? []));
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, barsPage());
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, marketBinding());
      if (url === `${API}/authoring/validations` && method === "POST") return s.onValidate(body);
      if (url.startsWith(`${API}/authoring/validations/`)) {
        const id = decodeURIComponent(url.slice(`${API}/authoring/validations/`.length));
        return s.validations[id] ? json(200, s.validations[id]) : json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
      }
      if (url === `${API}/authoring/registrations` && method === "POST") return s.onRegister(body);
      if (url.startsWith(`${API}/authoring/registrations/`)) {
        const id = decodeURIComponent(url.slice(`${API}/authoring/registrations/`.length));
        return s.registrations[id] ? json(200, s.registrations[id]) : json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
      }
      if (url.startsWith(`${API}/authoring/sources`)) {
        if (s.onSources) return s.onSources(url);
        return json(200, r3Sources([s.draft], [{ alpha_id: "sma-regime-example", alpha_version_id: "av_sma-regime-example_1.0.0", version_label: "1.0.0", lifecycle_state: "DRAFT" }]));
      }
      if (url === `${API}/previews` && method === "POST") return s.onPreview(body);
      if (url.startsWith(`${API}/previews/`)) {
        const id = decodeURIComponent(url.slice(`${API}/previews/`.length).split("?")[0]);
        const doc = [...pathAFixture("applied").previews, ...s.parity].find((item) => item.preview_id === id);
        return doc ? json(200, doc, { ETag: doc.etag }) : json(404, { error: { code: "PREVIEW_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) {
        if (url.includes("mode=REFACTOR_PARITY")) return json(200, r3ParityList(s.parity));
        return json(200, pathAFixture("applied").list);
      }
      if (url.startsWith(`${API}/drafts/${DFT}/revisions/`)) {
        const id = decodeURIComponent(url.slice(`${API}/drafts/${DFT}/revisions/`.length));
        const doc = s.revisions.find((item) => item.revision_id === id);
        return doc ? json(200, doc) : json(404, { error: { code: "DRAFT_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url === `${API}/drafts/${DFT}/revisions` && method === "POST") return s.onSave(body);
      if (url === `${API}/drafts` && method === "POST") return s.onDraftCreate(body);
      const child = s.created.find((item) => url.startsWith(`${API}/drafts/${item.draft_id}`));
      if (child) {
        if (url.includes("/revisions/")) return json(200, draftRevision({ revision_id: DR(9), seq: 1, kind: "CREATE" }, S4_SOURCE_CANDIDATE));
        if (url.includes("/previews")) return json(200, { ...r3ParityList([]), draft_id: child.draft_id });
        return json(200, child);
      }
      if (url.startsWith(`${API}/drafts/${DFT}`)) return s.draftRead?.() ?? json(200, s.draft, { ETag: s.draft.etag });
      return json(200, listPage([session()]));
    }),
  );
}

function renderAt(path: string, state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[state ? { pathname: path, state } : path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function cta(): HTMLButtonElement {
  const button = document.querySelector("[data-header-cta] button");
  if (!button) throw new Error("no header CTA");
  return button as HTMLButtonElement;
}

function ctaReason(): string {
  return document.querySelector("[data-header-cta] [data-reason]")?.textContent ?? "";
}

function gateLineText(): string {
  return document.querySelector("[data-gate-line]")?.textContent ?? "";
}

function chipLabels(): string[] {
  return [...document.querySelectorAll("[data-gate-strip] button")].map((item) => item.textContent ?? "");
}

function rowOf(scope: HTMLElement, key: string): string {
  const row = within(scope).getByText(key, { selector: ".k" }).parentElement as HTMLElement;
  return (row.querySelector(".v") as HTMLElement).textContent ?? "";
}

/** Waits until the element exists (a `waitFor` callback that throws while it is missing). */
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

async function openRefine(state: Server, entry?: unknown) {
  serve(state);
  const utils = renderAt(REFINE, entry);
  await waitFor(() => expect(cta().textContent).not.toBe(""));
  await waitFor(() => expect(document.querySelector("[data-refine-card='checkpoint']")).not.toBeNull());
  return utils;
}

const PERFORMANCE_WORDS = /PnL|Sharpe|profit factor|drawdown|win rate|trade count/i;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------ pure parts */

describe("03 selectors", () => {
  const draft = pathAFixture("applied").draft;
  const base = { draft, entryRevisionId: null, validation: null, axis: null, checking: false, registration: null };

  it("derives one business state from the read models", () => {
    expect(refineView({ ...base, draft: null })).toBe("no_source");
    expect(refineView(base)).toBe("clean");
    expect(refineView({ ...base, checking: true })).toBe("checking");
    expect(refineView({ ...base, validation: r3Validation("PASS") })).toBe("checked");
    expect(refineView({ ...base, validation: r3Validation("FAIL") })).toBe("problems");
    expect(refineView({ ...base, validation: r3Validation("PARSE_FAILED") })).toBe("problems");
    expect(refineView({ ...base, validation: r3Validation("REGISTERED_BYTES") })).toBe("registered_bytes");
    expect(refineView({ ...base, validation: r3Validation("PASS", { expired: true }) })).toBe("expired");
    expect(refineView({ ...base, validation: r3Validation("PASS", { source_digest: sha("other bytes") }) })).toBe("recover");
    expect(refineView({ ...base, axis: "STALE" })).toBe("recover");
    expect(refineView({ ...base, entryRevisionId: DR(1) })).toBe("recover");
    expect(refineView({ ...base, registration: r3Registration() })).toBe("registered");
  });

  it("prints only the states the receipt carries, and never a total of its own", () => {
    expect(gateCounts(r3Validation("FAIL").upstream_gates!.gates)).toBe("1 PASS · 1 FAIL · 5 SKIPPED");
    expect(gateCounts(r3Validation("PASS").upstream_gates!.gates)).toBe("7 PASS");
    const line = gateLine({ view: "checked", validation: r3Validation("PASS"), dr: DR(2), selected: null, checkedRevisionId: null });
    expect(line.text).toBe(`${R3_GATE_RECEIPT} · ${DR(2)} bytes ${sha(S4_SOURCE_CANDIDATE).slice(0, 15)}… · 7 PASS · all_pass true · expires ${utcTime(R3_EXPIRES)} · gate 7 heuristic`);
    expect(line.text).not.toMatch(/7\/7/);
  });

  it("labels parity PASS only for a finished exact comparison with zero differing bars", () => {
    expect(parityModel(r3Parity()).verdict).toBe("PASS");
    expect(parityModel(r3Parity({ e2: { ...r3Parity().e2!, differing_bars: 2 } })).verdict).toBe("DIFFERS");
    expect(parityModel(r3Parity({ status: "RUNNING", e2: null })).verdict).toBe("RUNNING");
  });

  it("ctaModel on registered with no prepareBlocked input keeps Prepare experiment disabled with PREPARE_REASON (the screen passes the live gate)", () => { // S12-P4A: retitled — the path is live since S5-A1
    const model = ctaModel({ view: "registered", draft, validation: null, reviewOpen: false, checkBlocked: null, registerBlocked: null, failDetail: null, registeredVersion: R3_ALPHA_VERSION });
    expect(model).toMatchObject({ label: "Prepare experiment", enabled: false, reason: PREPARE_REASON, title: `experiments.prepare · draft plan for ${R3_ALPHA_VERSION} · you approve compute on 04` });
  });

  it("resolves the allowlisted target key ai_native_refine only", () => {
    expect(resolveNavigationTarget("ai_native_refine", SID)).toBe(REFINE);
    expect(resolveNavigationTarget("ai_native_refine", null)).toBe("/research/quantbt/ai-native/refine");
  });
});

/* ---------------------------------------------------------------- screen */

describe("03 Refine candidate", () => {
  it("S12-P6 (QE-J03): a draft with no alpha id names one at review; Register stays disabled with the reason until the grammar holds", async () => {
    const state = baseServer();
    state.draft = { ...state.draft, alpha_id: null };
    await openRefine(state);
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    const review = await waitFor(() => {
      const card = document.querySelector("[data-refine-card='review']");
      if (!card) throw new Error("no review card");
      return card as HTMLElement;
    });
    const register = within(review).getByRole("button", { name: "Register DRAFT" }) as HTMLButtonElement;
    const field = within(review).getByRole("textbox", { name: "Alpha id" }) as HTMLInputElement;
    const reason = () => review.querySelector("[data-register-alpha-id-reason]")?.textContent ?? null;
    expect(register.disabled).toBe(true);
    expect(reason()).toBe("alpha id required · this draft has none · name the alpha it registers under");
    expect(register.getAttribute("aria-describedby")).toBe("an-register-alpha-id-reason");
    fireEvent.change(field, { target: { value: "Bad_Id" } });
    expect(register.disabled).toBe(true);
    expect(reason()).toBe("alpha id · a lowercase letter, then 2–63 of a–z, 0–9 or -");
    fireEvent.change(field, { target: { value: "delta-rsi-polynomial-alpha" } });
    expect(register.disabled).toBe(true);
    expect(reason()).toBe("alpha id · the built-in alpha is not a target for imported bytes");
    fireEvent.keyDown(register, { key: "Enter" });
    expect(posts("/authoring/registrations")).toHaveLength(0);
    fireEvent.change(field, { target: { value: "  qe-j03-alpha " } });
    expect(reason()).toBeNull();
    expect(register.disabled).toBe(false);
    fireEvent.click(register);
    await waitFor(() => expect(document.querySelector("[data-refine-card='registered']")).not.toBeNull());
    expect(document.querySelector("[data-refine-card='registered'] [data-registered-open]")?.getAttribute("href")).toMatch(/^\/research\/quantbt\/alphas\/[^/]+\/lineage\?av=/);
    const [registration] = posts("/authoring/registrations");
    expect(registration.body).toMatchObject({ validation_id: R3_VAL(1), acknowledged_source_digest: sha(S4_SOURCE_CANDIDATE), alpha_id: "qe-j03-alpha" });
  });

  it("S12-P6 (QE-J03): a draft that carries its alpha id shows no field and sends none", async () => {
    await openRefine(baseServer());
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    const review = await waitFor(() => {
      const card = document.querySelector("[data-refine-card='review']");
      if (!card) throw new Error("no review card");
      return card as HTMLElement;
    });
    expect(review.querySelector("[data-register-alpha-id]")).toBeNull();
    fireEvent.click(within(review).getByRole("button", { name: "Register DRAFT" }));
    await waitFor(() => expect(posts("/authoring/registrations")).toHaveLength(1));
    expect(posts("/authoring/registrations")[0].body).not.toHaveProperty("alpha_id");
  });

  it("S12-P19 (p19c-D3): a child's parent revision lives in the parent draft: a typed absence, never `reading` for ever", async () => {
    const state = baseServer();
    const headId = state.draft.head.revision_id;
    state.revisions = state.revisions.filter((item) => item.revision_id === headId);
    await openRefine(state);
    const absent = await found("[data-parent-absent]");
    expect(absent.textContent).toContain(state.draft.head.parent_revision_id as string);
    expect(document.body.textContent).not.toContain("reading the parent revision");
  });

  it("clean → Check candidate → PASS → Review registration → Register DRAFT → registered", async () => {
    await openRefine(baseServer());
    expect(cta().textContent).toBe("Check candidate");
    expect(cta().title).toBe(`authoring.validate · parse + gates on the ${DR(2)} bytes · no source write`);
    expect(chipLabels()).toEqual(["NOT_RUN"]);
    expect(screen.getByRole("button", { name: "gates not run · no receipt" })).toBeTruthy();
    expect(gateLineText()).toBe(`not checked · gates NOT_RUN · no receipt for the ${DR(2)} bytes`);
    openDock("Problems");
    expect(document.querySelector("[data-problem='PENDING_CHECK']")?.textContent).toContain(`Check has not run on ${DR(2)}`);
    expect(document.body.textContent).not.toMatch(/7\/7/);
    expect(document.body.textContent).not.toMatch(PERFORMANCE_WORDS);

    fireEvent.click(cta());
    await waitFor(() => expect(chipLabels()).toEqual(["1✓", "2✓", "3✓", "4✓", "5✓", "6✓", "7✓"]));
    const [check] = posts("/authoring/validations");
    expect(check.body).toMatchObject({ draft_id: DFT, revision_id: DR(2), expected_source_digest: sha(S4_SOURCE_CANDIDATE), session_id: SID });
    expect(typeof check.body?.idempotency_key).toBe("string");
    expect(screen.getByRole("button", { name: "gate 7 no-lookahead-static-scan PASS" }).getAttribute("title")).toBe(
      `gate 7 · no-lookahead-static-scan · PASS · receipt ${R3_GATE_RECEIPT}`,
    );
    expect(gateLineText()).toContain(`${R3_GATE_RECEIPT} · ${DR(2)} bytes sha256:`);
    expect(gateLineText()).toContain("· 7 PASS · all_pass true · expires");
    expect(document.querySelector("[data-problem='PASS']")?.textContent).toContain(`no problems · ${R3_GATE_RECEIPT} · 7 PASS on the ${DR(2)} bytes`);
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    expect(cta().title).toBe(reviewTitle(DR(2), R3_GATE_RECEIPT));

    fireEvent.click(screen.getByRole("button", { name: "gate 7 no-lookahead-static-scan PASS" }));
    expect(gateLineText()).toBe(`gate 7 · no-lookahead-static-scan · PASS · heuristic, not a causality certificate · ${R3_GATE_RECEIPT}`);

    fireEvent.click(cta());
    const review = await waitFor(() => {
      const card = document.querySelector("[data-refine-card='review']");
      if (!card) throw new Error("no review card");
      return card as HTMLElement;
    });
    expect(document.body.textContent).toContain(
      `Registration review for the ${DR(2)} bytes. Gates passed on these exact bytes and a DRAFT needs no evidence. Register only if this is the version you want.`,
    );
    expect(cta().disabled).toBe(true);
    expect(ctaReason()).toBe(CONFIRM_IN_CARD);
    expect(document.querySelector("[data-activity-chip]")?.textContent).toBe("awaiting confirmation"); // S12-A3I (A3 §13.2): a confirmation, not a compute approval
    expect(rowOf(review, "parity")).toBe("NOT_RUN · optional for a DRAFT");
    expect(rowOf(review, "evidence")).toBe("none required for a DRAFT");
    expect(rowOf(review, "scope")).toBe("registration only · no run, no activation");
    expect(rowOf(review, "version")).toBe("1.1.0 · declared in the source");
    const register = within(review).getByRole("button", { name: "Register DRAFT" });
    expect(register.getAttribute("title")).toBe(REGISTER_TITLE);
    expect(document.activeElement).toBe(register);
    expect(document.body.textContent).not.toMatch(/av_/);

    fireEvent.click(register);
    await waitFor(() => expect(document.querySelector("[data-refine-card='registered']")).not.toBeNull());
    const [registration] = posts("/authoring/registrations");
    expect(registration.body).toMatchObject({ validation_id: R3_VAL(1), acknowledged_source_digest: sha(S4_SOURCE_CANDIDATE) });
    const card = document.querySelector("[data-refine-card='registered']") as HTMLElement;
    expect(card.textContent).toContain(R3_ALPHA_VERSION);
    expect(rowOf(card, "receipt")).toBe("Import receipt · replayed false");
    expect(rowOf(card, "activation")).toBe("not on this screen");
    expect(rowOf(card, "version")).toBe("1.1.0 · registered");
    await waitFor(() => expect(cta().textContent).toBe("Prepare experiment"));
    expect(cta().disabled).toBe(true);
    expect(ctaReason()).toBe(PREPARE_REASON);
    expect(document.querySelector("[data-activity-chip]")?.textContent).toBe("registered");
    openDock("Source");
    await waitFor(() => expect(document.querySelector("[data-read-only-banner]")).not.toBeNull());
    expect(document.body.textContent).not.toMatch(/7\/7/);
    expect(document.body.textContent).not.toMatch(PERFORMANCE_WORDS);

    fireEvent.click(within(card).getByRole("button", { name: "Branch to edit" }));
    await waitFor(() => expect(posts("/drafts")).toHaveLength(1));
    expect(posts("/drafts")[0].body).toMatchObject({ origin: { kind: "PARENT_REVISION", parent_revision_id: DR(2) }, session_id: SID });
    await waitFor(() => expect(document.querySelector("[data-branched]")?.textContent).toContain("02 Write"));
    // A3 (closing, QE-P19C-branch-check): the child becomes the session's draft, as 02's Branch and 03's open version do.
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH" && call.url.endsWith(`/sessions/${SID}/context`)).map((call) => call.body?.pin))
      .toContainEqual([{ ref_kind: "DRAFT", ref: CHILD }]));
  });

  it("FAIL at gate 2: chips, counts, Problems and the CTA read the receipt; five gates SKIPPED", async () => {
    const state = baseServer();
    state.onValidate = () => {
      const record = r3Validation("FAIL");
      state.validations[record.validation_id] = record;
      state.snapshot = r3Snapshot("FAIL");
      return json(201, record);
    };
    await openRefine(state);
    fireEvent.click(cta());
    await waitFor(() => expect(chipLabels()).toEqual(["1✓", "2✗", "3–", "4–", "5–", "6–", "7–"]));
    expect(gateLineText()).toBe(`${R3_GATE_RECEIPT} · ${DR(2)} · 1 PASS · 1 FAIL · 5 SKIPPED · all_pass false`);
    expect(screen.getByRole("button", { name: "gate 3 digest-unique SKIPPED (fail-closed)" })).toBeTruthy();
    expect(cta().textContent).toBe("Fix problems");
    // S12-P4A (QF-03-12): Fix problems asks Build for a fix (conversation.send, the session's draft); the FAIL detail lives in the gate line and Problems.
    expect(cta().disabled).toBe(false);
    expect(cta().closest("[data-action-id]")?.getAttribute("data-action-id")).toBe("conversation.send");
    expect(ctaReason()).toBe("");
    expect(document.querySelector("[data-activity-chip]")?.textContent).toBe("blocked by contract");
    openDock("Problems");
    expect(screen.getByRole("tab", { name: "Problems · 1" })).toBeTruthy();
    const fail = document.querySelector("[data-problem='FAIL']") as HTMLElement;
    expect(fail.textContent).toContain(`gate 2 · entrypoint-importable · ${R3_FAIL_MESSAGE}`);
    expect(fail.querySelector("[data-native-code]")?.textContent).toBe("QUARANTINED_ENTRYPOINT");
    expect(document.querySelector("[data-problem='SKIPPED']")?.textContent).toContain("gates 3–7 SKIPPED (fail-closed) · register blocked → 409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED");
    fireEvent.click(screen.getByRole("button", { name: "gate 2 entrypoint-importable FAIL" }));
    expect(gateLineText()).toBe(`gate 2 · entrypoint-importable · FAIL · ${R3_FAIL_MESSAGE} · QUARANTINED_ENTRYPOINT · ${R3_GATE_RECEIPT}`);
    expect(document.body.textContent).not.toMatch(/7\/7/);
    expect(document.body.textContent).not.toMatch(/av_/);
  });

  // S12-P9 (DX-338, recheck LOW-3): a save that failed in transit keeps its key for that body only.
  it("a second save with other text on the same base sends another idempotency key (a transit failure never pins the key to the first text)", async () => {
    const server = baseServer();
    server.onSave = () => json(503, { error: { code: "AI_NATIVE_UNAVAILABLE", message: "unavailable" } });
    await openRefine(server);
    openDock("Source");
    const textbox = await screen.findByRole("textbox", { name: "Source" });
    changeSource(textbox, EDITED);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posts(`/drafts/${DFT}/revisions`)).toHaveLength(1));
    await waitFor(() => expect(sourceReadOnly(textbox)).toBe(false));
    changeSource(textbox, `${EDITED}# more\n`);
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posts(`/drafts/${DFT}/revisions`)).toHaveLength(2));
    const [first, second] = posts(`/drafts/${DFT}/revisions`).map((call) => call.body as { idempotency_key: string; source_text: string });
    expect(first.source_text).not.toBe(second.source_text);
    expect(first.idempotency_key).not.toBe(second.idempotency_key);
  });

  it("STALE: a save after the check moves the head; the old receipt never carries to the new bytes", async () => {
    await openRefine(baseServer());
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    openDock("Source");
    const textbox = await screen.findByRole("textbox", { name: "Source" });
    changeSource(textbox, EDITED);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posts(`/drafts/${DFT}/revisions`)).toHaveLength(1));
    expect(posts(`/drafts/${DFT}/revisions`)[0].body).toMatchObject({ expected_head_revision_id: DR(2), source_text: EDITED });
    await waitFor(() => expect(gateLineText()).toBe(`${R3_GATE_RECEIPT} · ${DR(2)} · superseded · source changed · nothing ran on the ${DR(3)} bytes`));
    expect(cta().textContent).toBe("Check candidate");
    expect(cta().disabled).toBe(false);
    expect(document.querySelector("[data-activity-chip]")?.textContent).toBe("context stale");
    openDock("Problems");
    expect(document.querySelector("[data-problem='STALE']")?.textContent).toContain(`the check ran on ${DR(2)} · nothing carries to the ${DR(3)} bytes`);
  });

  it("STALE since entry: 02 handed over dr 1, the head is dr 2 and nothing was checked", async () => {
    await openRefine(baseServer(), { source_ref: { kind: "WORKSPACE_REVISION", draft_id: DFT, revision_id: DR(1), digest: sha("x") } });
    expect(gateLineText()).toBe(`superseded · source changed · not checked · gates NOT_RUN · no receipt for the ${DR(2)} bytes`);
    expect(cta().textContent).toBe("Check candidate");
  });

  it("EXPIRED: the gate receipt's TTL passed; Check re-parses the same bytes", async () => {
    const state = baseServer("PASS");
    state.validations[R3_VAL(1)] = r3Validation("PASS", { expired: true });
    state.snapshot = r3Snapshot("PASS", { validationId: R3_VAL(1) });
    state.onValidate = () => {
      const fresh = r3Validation("PASS", { validation_id: R3_VAL(5) });
      state.validations[fresh.validation_id] = fresh;
      state.snapshot = r3Snapshot("PASS", { validationId: fresh.validation_id });
      return json(201, fresh);
    };
    await openRefine(state);
    await waitFor(() => expect(gateLineText()).toContain(`expired ${utcTime(R3_EXPIRES)}`));
    expect(cta().textContent).toBe("Check candidate");
    expect(cta().disabled).toBe(false);
    expect(document.querySelector("[data-expired-note]")?.textContent).toBe(EXPIRED_NOTE);
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    expect(posts("/authoring/validations")[0].body).toMatchObject({ revision_id: DR(2), expected_source_digest: sha(S4_SOURCE_CANDIDATE) });
  });

  it("bytes already registered: no gate ran; the review and the receipt resolve to the version the registry holds", async () => {
    const state = baseServer();
    state.onValidate = () => {
      const record = r3Validation("REGISTERED_BYTES");
      state.validations[record.validation_id] = record;
      return json(201, record);
    };
    state.onRegister = () => {
      const receipt = r3Registration({ mode: "REUSED_EXISTING", validation_id: R3_VAL(3), replayed: true });
      state.registrations[receipt.registration_id] = receipt;
      state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: receipt.alpha_version_id, registration_id: receipt.registration_id } };
      return json(200, receipt);
    };
    await openRefine(state);
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    expect(chipLabels()).toEqual(["NOT_RUN"]);
    expect(screen.getByRole("button", { name: "gates not run · no receipt" }).getAttribute("title")).toBe(`registry already contains these bytes · no gate ran on the ${DR(2)} bytes`);
    expect(gateLineText()).toBe(`registry already contains these bytes · ${R3_ALPHA_VERSION} · no gate ran on the ${DR(2)} bytes`);
    openDock("Problems");
    expect(document.querySelector("[data-problem='IN_REGISTRY']")?.textContent).toContain(`registry already contains these bytes · ${R3_ALPHA_VERSION}`);
    fireEvent.click(cta());
    const review = await found("[data-refine-card='review']");
    expect(rowOf(review, "gates")).toBe("NOT_RUN · registry already contains these bytes");
    fireEvent.click(within(review).getByRole("button", { name: "Register DRAFT" }));
    await waitFor(() => expect(document.querySelector("[data-refine-card='registered']")).not.toBeNull());
    const card = document.querySelector("[data-refine-card='registered']") as HTMLElement;
    expect(rowOf(card, "registry")).toBe("registry already contains these bytes");
    expect(rowOf(card, "gates")).toBe("NOT_RUN · registry already contains these bytes");
    expect(rowOf(card, "receipt")).toBe("Import receipt · replayed true");
  });

  it("a duplicate Register click sends one request, and a retry after a transient failure reuses the key", async () => {
    const state = baseServer();
    let answers = 0;
    state.onRegister = () => {
      answers += 1;
      if (answers === 1) return json(503, { error: { code: "VALIDATION_UNAVAILABLE", message: "busy" }, request_id: "r", details: { retry_after_ms: 1000 } });
      const receipt = r3Registration();
      state.registrations[receipt.registration_id] = receipt;
      state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: receipt.alpha_version_id, registration_id: receipt.registration_id } };
      return json(201, receipt);
    };
    await openRefine(state);
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    const review = await found("[data-refine-card='review']");
    const register = within(review).getByRole("button", { name: "Register DRAFT" });
    fireEvent.click(register);
    fireEvent.click(register);
    await waitFor(() => expect(document.querySelector("[data-refine-refusal]")).not.toBeNull());
    expect(posts("/authoring/registrations")).toHaveLength(1);
    fireEvent.click(within(document.querySelector("[data-refine-card='review']") as HTMLElement).getByRole("button", { name: "Register DRAFT" }));
    await waitFor(() => expect(document.querySelector("[data-refine-card='registered']")).not.toBeNull());
    const keys = posts("/authoring/registrations").map((call) => call.body?.idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("an upstream refusal keeps the native code and status verbatim in Problems", async () => {
    const state = baseServer();
    state.onRegister = () =>
      json(409, {
        error: { code: "REGISTRATION_UPSTREAM_REFUSED", message: "upstream said no" },
        request_id: "r",
        details: { native_code: "RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT", native_status: 409 },
      });
    await openRefine(state);
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    const review = await found("[data-refine-card='review']");
    fireEvent.click(within(review).getByRole("button", { name: "Register DRAFT" }));
    await waitFor(() => expect(document.querySelector("[data-refine-refusal]")?.textContent).toContain("409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT"));
    openDock("Problems");
    const refused = document.querySelector("[data-problem='REFUSED']") as HTMLElement;
    expect(refused.textContent).toContain("alpha.register_draft · 409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT");
    expect(refused.querySelector("[data-native-code]")?.textContent).toBe("RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT");
    expect(document.querySelector("[data-refine-card='registered']")).toBeNull();
    expect(document.body.textContent).not.toMatch(/av_/);
  });

  it("A3 closing 3 (QF-03-14): Test parity stays offered when the one preview.request gate is closed only by CHART_CURRENT (the chart shows the head's target preview), and stays blocked for any other closed reason", async () => {
    const closedBy = (reason_code: string, reason_detail: string) => {
      const state = baseServer();
      state.snapshot = { ...state.snapshot, available_actions: state.snapshot.available_actions.map((row) => row.action_id === "preview.request"
        ? { ...row, enabled: false, reason_code: reason_code as typeof row.reason_code, reason_detail } : row) };
      return state;
    };
    await openRefine(closedBy("AI_NATIVE_REASON_NOT_IN_PHASE", "CHART_CURRENT · chart already shows pv_aaaaaaaaaaaaaaaaaaaa"));
    const checkpoint = document.querySelector("[data-refine-card='checkpoint']") as HTMLElement;
    const parity = await waitFor(() => {
      const button = within(checkpoint).getByRole("button", { name: "Test parity" }) as HTMLButtonElement;
      if (button.disabled) throw new Error("parity not offered");
      return button;
    });
    fireEvent.click(parity);
    await waitFor(() => expect(posts("/previews")).toHaveLength(1));
    expect(posts("/previews")[0].body).toMatchObject({ mode: "REFACTOR_PARITY", target: { kind: "WORKSPACE_REVISION", revision_id: DR(2) }, baseline_revision_id: DR(1) });
    cleanup();
    await openRefine(closedBy("AI_NATIVE_REASON_NO_MARKET_BINDING", "pin a VENUE or FIXTURE market context first"));
    const blocked = within(document.querySelector("[data-refine-card='checkpoint']") as HTMLElement).getByRole("button", { name: "Test parity" }) as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
    expect(blocked.getAttribute("data-reason-kind")).not.toBeNull();
  });

  it("E2 refactor parity: the parent against the head at the chart's pins, exact, from the vt_ receipt", async () => {
    await openRefine(baseServer());
    const checkpoint = document.querySelector("[data-refine-card='checkpoint']") as HTMLElement;
    const test = await waitFor(() => {
      const button = within(checkpoint).getByRole("button", { name: "Test parity" }) as HTMLButtonElement;
      if (button.disabled) throw new Error("parity not offered yet");
      return button;
    });
    fireEvent.click(test);
    await waitFor(() => expect(posts("/previews")).toHaveLength(1));
    expect(posts("/previews")[0].body).toMatchObject({
      draft_id: DFT,
      mode: "REFACTOR_PARITY",
      target: { kind: "WORKSPACE_REVISION", revision_id: DR(2) },
      baseline_revision_id: DR(1),
      binding_ref: MKT,
      pins: pathAFixture("applied").previews.find((item) => item.preview_id === PV(2))?.spec.pins,
    });
    const parity = await waitFor(() => {
      const card = document.querySelector("[data-refine-card='parity']");
      if (!card) throw new Error("no parity card");
      return card as HTMLElement;
    });
    expect(parity.textContent).toContain(R3_VT);
    expect(parity.querySelector("[data-card-status]")?.textContent).toBe("PASS");
    expect(rowOf(parity, "compared")).toBe("17 bars · target notional · 0 differ");
    expect(rowOf(parity, "tolerance")).toBe("exact · bar for bar");
    expect(rowOf(parity, "lane")).toBe("preview lane · not a QuantBT result");
    expect(rowOf(parity, "not covered")).toBe("HTF alignment · hard-coded future knowledge · selection leakage");
    expect(document.body.textContent).not.toMatch(PERFORMANCE_WORDS);
  });

  it("no source: the inline picker lists drafts and registered versions; chat stays usable", async () => {
    serve(baseServer());
    renderAt("/research/quantbt/ai-native/refine");
    await waitFor(() => expect(document.querySelector("[data-refine-picker]")).not.toBeNull());
    expect(cta().textContent).toBe("Check candidate");
    expect(cta().disabled).toBe(true);
    expect(ctaReason()).toBe("no source · pick a draft or create a candidate");
    await waitFor(() => expect(document.querySelector(`[data-pick-draft='${DFT}']`)).not.toBeNull());
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
    fireEvent.click(within(document.querySelector("[data-pick-version='av_sma-regime-example_1.0.0']") as HTMLElement).getByRole("button", { name: "opens a child draft" }));
    await waitFor(() => expect(posts("/drafts")).toHaveLength(1));
    expect(posts("/drafts")[0].body).toMatchObject({ origin: { kind: "REGISTERED_VERSION", alpha_version_id: "av_sma-regime-example_1.0.0" } });
  });

  it("opening a workspace draft from the picker binds 03 to its head", async () => {
    serve(baseServer());
    renderAt("/research/quantbt/ai-native/refine");
    const row = await found(`[data-pick-draft='${DFT}']`);
    fireEvent.click(within(row).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(cta().disabled).toBe(false));
    expect(cta().title).toBe(`authoring.validate · parse + gates on the ${DR(2)} bytes · no source write`);
  });

  it("a draft that cannot be read answers one neutral notice", async () => {
    const state = baseServer();
    state.draftRead = () => json(404, { error: { code: "DRAFT_NOT_READABLE", message: "nope" }, request_id: "r" });
    serve(state);
    renderAt(REFINE);
    await waitFor(() => expect(document.body.textContent).toMatch(/You don't have access to this in your current workspace, or it doesn't exist\./));
    expect(document.querySelector("[data-refine-card='checkpoint']")).toBeNull();
  });

  it("F86: picker bounds registered versions to 50 rows per window, shows server total/cursor, and keeps child-draft & View source working", async () => {
    const many = Array.from({ length: 65 }, (_, idx) => {
      const n = String(idx + 1).padStart(3, "0");
      return {
        alpha_id: `alpha-${n}`,
        alpha_version_id: `av_alpha-${n}_1.0.0`,
        version_label: "1.0.0",
        lifecycle_state: "DRAFT",
      };
    });
    const state = baseServer();
    state.onSources = () =>
      json(200, {
        ...r3Sources([state.draft], many),
        registered: { availability: "AVAILABLE", entries: many, total: 120, next_cursor: "cur_page_2", absence: null },
      });
    serve(state);
    renderAt("/research/quantbt/ai-native/refine");
    const list = await found("[data-registered-list]");
    expect(list.getAttribute("data-registered-loaded")).toBe("65");
    expect(list.getAttribute("data-registered-shown")).toBe("50");
    expect(document.querySelectorAll("[data-pick-version]")).toHaveLength(50);
    expect(list.querySelector("[data-registered-count]")?.textContent).toContain("showing 1–50 of 65 matching loaded · 65 loaded · 120 registered in this workspace · partial · 65 of 120 loaded · more on the server");

    fireEvent.click(within(list as HTMLElement).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(document.querySelectorAll("[data-pick-version]")).toHaveLength(15));
    expect(document.querySelector("[data-pick-version='av_alpha-051_1.0.0']")).not.toBeNull();
    expect(within(document.querySelector("[data-pick-version='av_alpha-051_1.0.0']") as HTMLElement).getByRole("button", { name: "View source" })).toBeTruthy();

    fireEvent.click(within(document.querySelector("[data-pick-version='av_alpha-051_1.0.0']") as HTMLElement).getByRole("button", { name: "opens a child draft" }));
    await waitFor(() => expect(posts("/drafts")).toHaveLength(1));
    expect(posts("/drafts")[0].body).toMatchObject({ origin: { kind: "REGISTERED_VERSION", alpha_version_id: "av_alpha-051_1.0.0" } });
  });
});

/* ------------------------------------------------- S4-A2 F-05b (PV8 fixes) */

describe("03 F-05b", () => {
  async function toReview() {
    await openRefine(baseServer());
    fireEvent.click(cta());
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    return found("[data-refine-card='review']");
  }

  it("1 · Cancel returns focus to the CTA once it is enabled again", async () => {
    const review = await toReview();
    expect(cta().disabled).toBe(true);
    fireEvent.click(within(review).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(cta()));
    expect(cta().disabled).toBe(false);
    expect(document.querySelector("[data-refine-card='review']")).toBeNull();
  });

  it("2 · one application live region says Check/outcome/receipt/parity; the input keeps its own accessible announcements", async () => {
    await openRefine(baseServer());
    const live = () => [...document.querySelectorAll("[aria-live]")]
      .filter((region) => !region.matches(".an-source-input .cm-announced"));
    expect(live()).toHaveLength(1);
    const inputAnnouncements = document.querySelectorAll(".an-source-input .cm-announced");
    expect(inputAnnouncements).toHaveLength(1);
    expect(inputAnnouncements[0]?.getAttribute("aria-live")).toBe("polite");
    const region = document.querySelector("[data-live-region]") as HTMLElement;
    expect(region.getAttribute("aria-live")).toBe("polite");
    fireEvent.click(cta());
    await waitFor(() => expect(region.textContent).toContain(`${R3_VAL(1)} · PASS · gates pass · ${R3_GATE_RECEIPT} on these bytes`));
    await waitFor(() => expect(cta().textContent).toBe("Review registration"));
    fireEvent.click(cta());
    const review = await found("[data-refine-card='review']");
    fireEvent.click(within(review).getByRole("button", { name: "Register DRAFT" }));
    await waitFor(() => expect(region.textContent).toContain(`reg_${"a".repeat(19)}b · ${R3_ALPHA_VERSION} · DRAFT · replayed false`));
    expect(live()).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(live()).toHaveLength(1);
  });

  it("2 · E2 parity transitions are announced from the vt_ receipt", async () => {
    await openRefine(baseServer());
    const checkpoint = document.querySelector("[data-refine-card='checkpoint']") as HTMLElement;
    const test = await waitFor(() => {
      const button = within(checkpoint).getByRole("button", { name: "Test parity" }) as HTMLButtonElement;
      if (button.disabled) throw new Error("not yet");
      return button;
    });
    fireEvent.click(test);
    await waitFor(() => expect(document.querySelector("[data-live-region]")?.textContent).toContain(`${R3_VT} · E2 parity · SUCCEEDED · 0 of 17 bars differ`));
  });

  it("3 · the gate row wraps as a whole: chips on one line, the gate line on its own full-width line at ≤ 1440", () => {
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    const block = css.slice(css.indexOf("/* S4-A2 F-05b"), css.indexOf("/* end S4-A2 F-05b */"));
    expect(block).toMatch(/\.an-refine-gates \{\s*flex-wrap: wrap;/);
    expect(block).toMatch(/@media \(max-width: 1440px\) \{\s*\.an-gate-line \{\s*flex: 1 0 100%;/);
    expect(block).toMatch(/\.an-gate-chip \{\s*flex: none;/);
  });

  it("4 · authoring off: the neutral flag-off notice, the CTA disabled with it, no `no revision` phrase", async () => {
    const state = baseServer();
    state.onValidate = () => json(404, { error: { code: "AI_NATIVE_AUTHORING_NOT_ENABLED", message: "off" }, request_id: "r" });
    await openRefine(state);
    fireEvent.click(cta());
    await waitFor(() => expect(ctaReason()).toBe(AI_NATIVE_COPY.notEnabled));
    expect(cta().disabled).toBe(true);
    expect((await found("[data-flag-off]")).textContent).toContain(AI_NATIVE_COPY.notEnabled);
    expect(document.body.textContent).not.toMatch(/no revision/);
  });

  it("4 · drafts off: the draft read's flag-off answer is the notice and the CTA reason, never `no source`", async () => {
    const state = baseServer();
    state.draftRead = () => json(404, { error: { code: "AI_NATIVE_DRAFTS_NOT_ENABLED", message: "off" }, request_id: "r" });
    serve(state);
    renderAt(REFINE);
    await found("[data-flag-off]");
    expect(ctaReason()).toBe(AI_NATIVE_COPY.notEnabled);
    expect(cta().disabled).toBe(true);
    expect(document.body.textContent).not.toMatch(/no revision|pick a draft or (create|start) a candidate/);
    expect(gateLineText()).toBe("not checked · gates NOT_RUN · no source selected");
  });

  it("5 · a 503 on Check keeps the generic sentence and adds the code and the Retry-After hint on 03 only", async () => {
    const state = baseServer();
    state.onValidate = () =>
      json(503, { error: { code: "VALIDATION_UNAVAILABLE", message: "busy" }, request_id: "r", details: { retry_after_ms: 2000 } }, { "Retry-After": "2" });
    await openRefine(state);
    fireEvent.click(cta());
    const line = await found("[data-refine-refusal]");
    expect(line.textContent).toContain(`authoring.validate · not done · VALIDATION_UNAVAILABLE · ${AI_NATIVE_COPY.unavailable} · try again in 2 s`);
  });

  it("5 · retryHint is additive: header seconds first, then details.retry_after_ms; the shared sentence is unchanged", () => {
    expect(retryHint({ retryAfterSeconds: "3", details: { retry_after_ms: 9000 } })).toBe("try again in 3 s");
    expect(retryHint({ retryAfterSeconds: null, details: { retry_after_ms: 1500 } })).toBe("try again in 2 s");
    expect(retryHint(new Error("x"))).toBeNull();
    expect(toAiNativeRefusal(new Error("x")).message).not.toContain("try again in");
  });
});

describe("S10-A1 · F7-19: the agent's preview receipts of this draft render on 03", () => {
  it("renders a PREVIEW_RECEIPT card of this draft from the conversation and ignores one of another draft", async () => {
    const state = baseServer();
    const card = (draftId: string, previewId: string) => ({ kind: "PREVIEW_RECEIPT", preview_id: previewId, draft_id: draftId, mode: "REFACTOR_PARITY", status: "QUEUED", current: false, source_digest: sha("7"), label: "Preview — not a QuantBT result" });
    const completed = (sequence: number, body: unknown, toolCallId: string) => ({
      ...ev("tool.call.completed", { tool_call_id: toolCallId, name: "preview.request", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: "x", card: body }, sequence),
      turn_id: AGENT_TRN,
      attempt_id: ATT,
    }) as AiNativeEvent;
    state.activity = [completed(3, card(DFT, R3_VT), "tc_pv_1"), completed(4, card("dft_otherdraftaaaaaaaaa", "vt_otherpreviewaaaaaaa"), "tc_pv_2")];
    await openRefine(state);
    await waitFor(() => expect(document.querySelector(`[data-entry="preview-receipt"] [data-preview-receipt="${R3_VT}"]`)).not.toBeNull());
    expect(document.querySelectorAll('[data-entry="preview-receipt"]')).toHaveLength(1);
    expect(document.querySelector('[data-preview-receipt="vt_otherpreviewaaaaaaa"]')).toBeNull();
  });
});

// S11-B1
describe("S11-B1 · BR-61 the latest validation after a reload, F7-18 gate lines, BR-60 Inputs with provenance", () => {
  /** The refine server plus the two S11-B1 reads (the latest validation of the head, the head's contract read). */
  async function openWith(state: Server, latest: unknown, contract: unknown) {
    serve(state);
    const inner = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith(`${API}/authoring/validations?`)) {
          calls.push({ url, method: "GET", body: undefined });
          return json(200, latest, { ETag: '"latest-1"' });
        }
        if (url === `${API}/drafts/${DFT}/revisions/${DR(2)}/contract`) {
          calls.push({ url, method: "GET", body: undefined });
          return json(200, contract, { ETag: '"contract-1"' });
        }
        return inner(url, init);
      }),
    );
    const utils = renderAt(REFINE);
    await waitFor(() => expect(cta().textContent).not.toBe(""));
    return utils;
  }

  it("reads the FAIL record of the head bytes back after a reload (no id in hand) and prints the gate's lines as located by the AI Native parse", async () => {
    const fail = r3Validation("FAIL");
    await openWith(baseServer("FAIL"), latestDoc(fail), contractDoc([rangeParameter("fast", 5, 20)]));
    await waitFor(() => expect(calls.some((call) => call.url === `${API}/authoring/validations?draft_id=${DFT}&revision_id=${DR(2)}`)).toBe(true));
    openDock("Problems");
    const row = await found('[data-problem="FAIL"]');
    await waitFor(() => expect(row.textContent).toContain(`gate 2 · entrypoint-importable · ${R3_FAIL_MESSAGE} · lines 3–7`));
    expect((row.querySelector("[title]") as HTMLElement).title).toContain("lines located by the AI Native parse · not by the upstream analyser");
    expect(document.body.textContent).not.toContain("the receipt is not held in this view");
  });

  it("never shows a record of older bytes as this source's: the latest read naming other bytes leaves the view on the axis", async () => {
    const old = r3Validation("PASS", {}, S4_SOURCE_CANDIDATE);
    const latest = latestDoc(null, { axis: "STALE", other_bytes: { validation_id: old.validation_id, revision_id: DR(1), source_digest: sha("older bytes"), outcome: "PASS", created_at_utc_ms: 1 } });
    await openWith(baseServer("NOT_CHECKED"), latest, contractDoc([]));
    await waitFor(() => expect(calls.some((call) => call.url.startsWith(`${API}/authoring/validations?`))).toBe(true));
    expect(cta().textContent).toBe("Check candidate");
    expect(chipLabels().join(" ")).not.toContain("✓");
  });

  // S12-P11 (w1, QE-T023 on the cell): the head's bytes were checked PASS in another draft of the workspace; the snapshot's
  // alpha.register_draft names that record. 03 must read the head's latest record instead of waiting forever on "reading the gate receipt".
  it("reads the head's latest record when the snapshot's validation belongs to another draft on the same bytes (no dead end)", async () => {
    const OTHER = `dft_${"b".repeat(19)}q`;
    const foreign = r3Validation("PASS", { draft_id: OTHER });
    const state = baseServer("PASS");
    state.validations[foreign.validation_id] = foreign;
    state.snapshot = r3Snapshot("PASS", { validationId: foreign.validation_id });
    await openWith(state, latestDoc(foreign), contractDoc([]));
    await waitFor(() => expect(calls.some((call) => call.url === `${API}/authoring/validations?draft_id=${DFT}&revision_id=${DR(2)}`)).toBe(true));
    await waitFor(() => expect(gateLineText()).toContain(R3_GATE_RECEIPT));
    expect(cta().textContent).toBe("Review registration");
    await waitFor(() => expect(cta().disabled).toBe(false));
    expect(ctaReason()).not.toContain("reading the gate receipt");
  });

  // S12-P11 (QE-W1-03-duplicate-bytes on d2929169): the other draft's record sits on that draft's revision; the review names this
  // draft's head as the bytes it registers and says where the same bytes were checked, never the other draft's revision as its own.
  it("Review registration shows this draft's head bytes and names the other draft whose record checked the same bytes", async () => {
    const OTHER = `dft_${"b".repeat(19)}q`;
    const OTHER_REV = `dr_${"c".repeat(20)}`;
    const foreign = r3Validation("PASS", { draft_id: OTHER, revision_id: OTHER_REV });
    const state = baseServer("PASS");
    state.validations[foreign.validation_id] = foreign;
    state.snapshot = r3Snapshot("PASS", { validationId: foreign.validation_id });
    await openWith(state, latestDoc(foreign), contractDoc([]));
    await waitFor(() => expect(cta().disabled).toBe(false));
    fireEvent.click(cta());
    const review = await waitFor(() => {
      const card = document.querySelector("[data-refine-card='review']");
      if (!card) throw new Error("no review card");
      return card as HTMLElement;
    });
    const kv = (key: string) => [...review.querySelectorAll(".an-kv")].find((row) => row.querySelector(".k")?.textContent === key)?.querySelector(".v")?.textContent ?? "";
    const bytes = kv("bytes");
    expect(bytes).toContain(DR(2));
    expect(bytes).not.toContain(OTHER_REV);
    expect(kv("checked")).toBe(`${foreign.validation_id} · same bytes checked in ${OTHER}`);
  });

  // A3 closing (QE-W1-03-duplicate-bytes, DX-456): another draft registered these bytes, so the server turns Register off and its
  // reason_detail names the version and the draft; the CTA reason carries it, never only "these bytes are registered".
  it("Register off for bytes registered from another draft: the CTA reason names the version and the draft", async () => {
    const OTHER = `dft_${"b".repeat(19)}q`;
    const foreign = r3Validation("PASS", { draft_id: OTHER });
    const state = baseServer("PASS");
    state.validations[foreign.validation_id] = foreign;
    const snap = r3Snapshot("PASS", { validationId: foreign.validation_id });
    const detail = `already registered · ${R3_ALPHA_VERSION} · from draft ${OTHER}`;
    state.snapshot = { ...snap, available_actions: snap.available_actions.map((row) => row.action_id === "alpha.register_draft"
      ? { ...row, enabled: false, target_ref: null, reason_code: "AI_NATIVE_REASON_HEAD_REGISTERED", reason_detail: detail } : row) };
    await openWith(state, latestDoc(foreign), contractDoc([]));
    await waitFor(() => expect(gateLineText()).toContain(R3_GATE_RECEIPT));
    await waitFor(() => expect(ctaReason()).toBe(`${reasonText("AI_NATIVE_REASON_HEAD_REGISTERED")} · ${detail}`));
    expect(cta().disabled).toBe(true);
  });

  it("draws Inputs from the head's contract read with fixed / default / user / agent kept apart", async () => {
    const contract = contractDoc([rangeParameter("fast", 5, 20, { user_selected: userSelected(9, 2), suggested: { value: 12, preview_id: R3_VT } }), NOTIONAL]);
    await openWith(baseServer("NOT_CHECKED"), latestDoc(null), contract);
    openDock("Inputs");
    const fast = await found('[data-input-provenance="fast"]');
    const userPreview = contract.parameters[0].user_selected?.preview_id;
    expect(fast.textContent).toBe(`default · not declared · user 9 · ${userPreview} · agent 12 · ${R3_VT}`);
    expect(document.querySelector('[data-input-provenance="notional"]')?.textContent).toBe("fixed · declared · user · not selected · agent · no suggestion");
    expect(document.querySelector("[data-refine-inputs]")?.textContent).toContain("Inputs · declared in ALPHA_CONTRACT · fixed / default / user / agent kept apart");
  });
});
// end S11-B1

// S11-F2 (A 3.4 / CA-10): `Find counterexamples` and `Send to full verification` from the server's affordances, never a client-side no-op.
describe("S11-F2 · 03 Actions from the server's affordances (A 3.4 / CA-10)", () => {
  const NEW_AN = "an_cccccccccccccccccccc";
  function Where() {
    const location = useLocation();
    return <div data-testid="where">{location.pathname}</div>;
  }
  async function openWith(state: Server, extra: (url: string, method: string) => Response | undefined) {
    serve(state);
    const inner = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = (init?.method ?? "GET").toUpperCase();
        const answer = extra(url, method);
        if (!answer) return inner(url, init);
        calls.push({ url, method, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined });
        return answer;
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[REFINE]}>
          <Where />
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
            <Route path="/research/quantbt/runs/new" element={<div data-testid="new-run">new run</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(cta().textContent).not.toBe(""));
    await waitFor(() => expect(document.querySelector("[data-refine-card='checkpoint'], [data-refine-card='registered']")).not.toBeNull());
  }
  const withActions = (state: Server, actions: ReturnType<typeof affordance>[]) => ({ ...state.snapshot, available_actions: [...state.snapshot.available_actions, ...actions] });
  const nav = affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "ai_native_loop", ref: null } });
  function actions(): HTMLElement {
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    return document.querySelector("[data-actions-popover]") as HTMLElement;
  }
  const lineOf = (pop: HTMLElement, label: string) => [...pop.querySelectorAll("*")].map((node) => node.textContent ?? "").find((text) => text.startsWith(`${label} · `)) ?? null;

  it("Find counterexamples runs the negation of the analysis the server names (counter_of_analysis_id); unregistered → Send to full verification says why", async () => {
    const state = baseServer("NOT_CHECKED");
    state.snapshot = withActions(state, [nav, affordance({ action_id: "analysis.find_counterexamples", target_ref: AN_STUDY, effect_class: "ANALYZE_BOUNDED" })]);
    const study = analysisDoc();
    await openWith(state, (url, method) => {
      if (url.startsWith(`${API}/analyses/${AN_STUDY}`) && method === "GET") return json(200, study, { ETag: '"an-1"' });
      if (url === `${API}/market-context/${MKT}/episodes` && method === "POST") return json(200, { ...study.episode_set, analysis_id: NEW_AN });
      return undefined;
    });
    let pop = actions();
    expect(within(pop).getByRole("button", { name: "Find counterexamples" }).hasAttribute("disabled")).toBe(false);
    expect(lineOf(pop, "Send to full verification")).toBe(`Send to full verification · ${reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION")}`);
    fireEvent.click(within(pop).getByRole("button", { name: "Find counterexamples" }));
    await waitFor(() => expect(posts("/episodes")).toHaveLength(1));
    expect(posts("/episodes")[0]!.body).toMatchObject({ counter_of_analysis_id: AN_STUDY, session_id: SID, predicate: { op: "<" }, scan: { binding_ref: MKT } });
    await waitFor(() => expect(document.querySelector("[data-counter-note]")?.textContent).toBe(`counterexamples of ${AN_STUDY} · ${NEW_AN} · matched 3 · eligible 2 · read it on 02 Write`));
    pop = actions();
    expect(pop.textContent).not.toContain("not comparable · align the binding first");
  });

  it("a NOT_COMPARABLE row says the hi-fi reason; no row says the action is not offered; nothing is posted", async () => {
    const state = baseServer("NOT_CHECKED");
    state.snapshot = withActions(state, [affordance({ action_id: "analysis.find_counterexamples", target_ref: AN_STUDY, enabled: false, reason_code: "AI_NATIVE_REASON_NOT_COMPARABLE", reason_detail: "align the binding first", effect_class: "ANALYZE_BOUNDED" })]);
    await openWith(state, () => undefined);
    const pop = actions();
    expect(lineOf(pop, "Find counterexamples")).toBe("Find counterexamples · not comparable · align the binding first");
    expect(posts("/episodes")).toHaveLength(0);
    cleanup();
    await openWith(baseServer("NOT_CHECKED"), () => undefined);
    expect(lineOf(actions(), "Find counterexamples")).toBe("Find counterexamples · analysis.find_counterexamples is not offered in this session");
  });

  it("registered: Send to full verification is the server's navigation.resolve → New Run; no POST", async () => {
    const state = baseServer("PASS");
    const receipt = r3Registration();
    state.registrations[receipt.registration_id] = receipt;
    state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: receipt.alpha_version_id, registration_id: receipt.registration_id } };
    state.snapshot = withActions({ ...state, snapshot: r3Snapshot("PASS", { registered: true }) }, [nav]);
    await openWith(state, () => undefined);
    await waitFor(() => expect(document.querySelector("[data-refine-card='registered']")).not.toBeNull());
    const pop = actions();
    const button = within(pop).getByRole("button", { name: "Send to full verification" });
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.getAttribute("title")).toContain(receipt.alpha_version_id);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/research/quantbt/runs/new"));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});
// end S11-F2

// S12-P7 (DX-335): #7 unsaved 02 edits are named on 03; #10 the source picker tells drafts apart.
describe("03 clear-flow (S12-P7, DX-335)", () => {
  const BUFFER = `ai-native:source-buffer:@no-principal:${DFT}`;

  it("an unsaved 02 buffer of the session's draft is named above Check candidate: it is not part of this check", async () => {
    const head = pathAFixture("applied").draft.head;
    window.sessionStorage.setItem(
      BUFFER,
      JSON.stringify({ base: { revision_id: head.revision_id, source_text: S4_SOURCE_CANDIDATE, source_digest: head.source_digest }, text: EDITED }),
    );
    await openRefine(baseServer());
    const notice = await found("[data-unsaved-buffer-notice]");
    expect(notice.textContent).toContain("unsaved edits on 02 are not part of this check · save them first");
    expect(notice.textContent).toContain(head.revision_id);
    expect(posts("/authoring/validations")).toHaveLength(0);
  });

  it("no buffer: no notice", async () => {
    await openRefine(baseServer());
    expect(document.querySelector("[data-unsaved-buffer-notice]")).toBeNull();
  });

  it("the picker row of an unnamed registered draft leads with words (alpha or unnamed draft, declared version, head time); ids stay, mono, secondary", async () => {
    const state = baseServer();
    state.draft = {
      ...state.draft,
      alpha_id: null,
      head: { ...state.draft.head, version_label: "1.1.0", contract_parse: { state: "PARSED", reason_code: null } },
      registration: { state: "DRAFT", alpha_version_id: R3_ALPHA_VERSION, registration_id: null },
    };
    serve(state);
    renderAt("/research/quantbt/ai-native/refine");
    const row = await found(`[data-pick-draft='${DFT}']`);
    const head = row.querySelector("[data-pick-head]") as HTMLElement;
    expect(head.textContent).toContain("unnamed draft");
    expect(head.textContent).toContain("declared 1.1.0");
    expect(head.textContent).toContain(new Date(state.draft.head.created_at_utc_ms).toISOString());
    expect(head.textContent).not.toContain(DFT);
    const ids = row.querySelector("[data-pick-ids]") as HTMLElement;
    expect(ids.className).toContain("mono");
    expect(ids.textContent).toContain(DFT);
    expect(ids.textContent).toContain(state.draft.head.revision_id);
    expect(ids.textContent).toContain(R3_ALPHA_VERSION);
  });
});
// end S12-P7
