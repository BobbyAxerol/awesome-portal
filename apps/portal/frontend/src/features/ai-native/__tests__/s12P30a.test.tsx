/**
 * S12-P30A · the walk-through backlog on the AI Native screens (A2 §11.4,
 * REAL_BROWSER_E2E_REPORT "Clear-flow walk-through" and the S12-P13 paragraph).
 *
 * UI_FIXTURE lane (fetch stubs, jsdom): one block per row, written failing
 * first. Rows: #4, #5, #6, #9, #13, #14, #15, #20, #23, #24 and the 03 items
 * of S12-P13 (expired gate line, the Check reason and its kind). Nothing here
 * is a real-lane receipt.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PortalApiError } from "../../../lib/api";
import { AiNativeModule } from "../AiNativeModule";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { AiNativeAnalysis, AiNativeArtifactManifest, SessionSnapshot, SnapshotAxes } from "../api/types";
import { AI_NATIVE_ROOT, AI_NATIVE_REFINE, AI_NATIVE_WRITE, refinePath, sessionPath, writePath } from "../routes";
import { PlanDataFields, useDatasetChoices } from "../screens/PlanDataFields";
import { SessionAnalyses } from "../screens/SessionAnalyses";
import { TurnMessage } from "../screens/StartResearch";
import { nextStep, resumeRows, RESUME_ROW_READS, type ResumeFacts } from "../state/axes";
import { sessionTitleOf } from "../state/conversation";
import { DOCK_DRAFT_READING, DOCK_NO_SOURCE, DOCK_SESSION_WAIT, dockSourceWait } from "../state/drafts";
import { useResumeRead } from "../state/resumeFacts";
import type { ConversationTurn } from "../state/conversation";
import { gateLine, headerChip } from "../state/refine";
import { experimentLabel } from "../state/verify";
import { analysisRows, buildSpec, EMPTY_FORM } from "../state/writeIndicator";
import { analysisDoc, attempt, DR, json, listPage, r3Validation, R3_EXPIRES, session, SID, snapshot } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_p30a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const SID_B = "ses_bbbbbbbbbbbbbbbbbbbb";

const CATALOG = {
  schema_version: "research.dataset-catalog.v1",
  coverage_rule: "month partitions",
  datasets: [
    {
      dataset_id: "crypto-binance-1m",
      venue: "Binance futures 1m candles",
      availability: "available",
      unavailable_reason: null,
      source_class: "historical",
      usage_scopes: ["research"],
      excluded_scopes: [],
      source_timezone: "UTC",
      calendar_policy: "CRYPTO_24_7",
      timeframes: ["1h", "4h"],
      symbols: { state: "PUBLISHED", reason: null, total: 2, truncated: false, items: [{ symbol: "BTCUSDT", contract_kind: "PERPETUAL", coverage: null }, { symbol: "ETHUSDT", contract_kind: "PERPETUAL", coverage: null }] },
    },
  ],
};

type Handler = (url: string, method: string) => Response | Promise<Response> | undefined;
let calls: { url: string; method: string }[] = [];

function serve(handler: Handler = () => undefined, snap: SessionSnapshot = snapshot()) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method });
      const answer = await handler(url, method);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.includes("/snapshot")) return json(200, snap);
      if (url.startsWith(`${API}/sessions`) && method === "GET" && !url.includes("/analyses")) return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}

function mountAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="*" element={<div data-testid="outside" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const analysesPage = (items: { analysis_id: string; kind: string; question: string; status: string }[], sessionId = SID) => ({
  schema_version: "ai_native.analysis_list.v1",
  session_id: sessionId,
  items: items.map((item) => ({ ...item, attempts: 1, binding_ref: null, created_at_utc_ms: 1760000000000, updated_at_utc_ms: 1760000000000 })),
  as_of_utc_ms: 1760000000000,
  complete: true,
  continuation: null,
  etag: "\"an-list\"",
});

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ #4 */

describe("#4 the output-name refusal names the rule that failed", () => {
  const blocked = (outputName: string) => {
    const built = buildSpec({ ...EMPTY_FORM, kind: "FORMULA", question: "q", expression: "1+1", outputName }, null, null);
    return built.kind === "blocked" ? built.reason : null;
  };
  it("a 48-character name reads the length rule as well as the characters", () => {
    expect(blocked("a".repeat(48))).toBe("the output name starts with a lowercase letter, then lowercase letters, digits or _ · 32 characters at most");
  });
  it("a name that starts with a digit gets the same whole rule", () => {
    expect(blocked("1abc")).toContain("starts with a lowercase letter");
  });
  it("`code` is the one name the worker reserves, and the form says so before any job", () => {
    expect(blocked("code")).toBe("the output name code is reserved · pick another");
  });
  it("32 characters still pass", () => {
    expect(blocked("a".repeat(32))).toBeNull();
  });
});

/* ------------------------------------------------------------------ #5 */

describe("#5 a formula card shows the value without Open code", () => {
  const manifest = (patch: Partial<AiNativeArtifactManifest>): AiNativeArtifactManifest => ({
    artifact_id: "art_aaaaaaaaaaaaaaaaaaaa",
    attempt_id: attempt().attempt_id,
    artifact_key: "seven",
    kind: "TABLE",
    schema_version: "ai_native.artifact.table.v1",
    title: "Formula result seven",
    state: "READY",
    columns: ["name", "value"],
    rows_count: 1,
    digest: null,
    size_bytes: null,
    inline_rows: [{ name: "seven", value: "7" }],
    next_cursor: null,
    coverage: "COMPLETE",
    truncated: false,
    not_persisted_reason: null,
    created_at_utc_ms: 1760000000000,
    ...patch,
  }) as AiNativeArtifactManifest;
  const formula = (artifacts: AiNativeArtifactManifest[], patch: Partial<AiNativeAnalysis> = {}): AiNativeAnalysis => {
    const base = analysisDoc();
    return analysisDoc({
      spec: { ...base.spec, kind: "FORMULA", definition_version: "formula.v1", parameters: { expression: "2*3+1", output_name: "seven" }, inputs: { ...base.spec.inputs, binding_ref: null } } as AiNativeAnalysis["spec"],
      episode_set: null,
      artifacts,
      ...patch,
    });
  };
  const rowOf = (analysis: AiNativeAnalysis) => analysisRows({ analysis, binding: null, exposures: null, sourcePinned: null }).find((row) => row.k === "result");

  it("a scalar reads name = value, verbatim, on the card", () => {
    expect(rowOf(formula([manifest({})]))).toMatchObject({ v: "seven = 7" });
  });
  it("a value the worker published as null reads its absence, never 0", () => {
    expect(rowOf(formula([manifest({ inline_rows: [{ name: "seven", value: null }] })]))).toMatchObject({ v: "seven · no value · the formula is undefined here", absent: true });
  });
  it("a series names its rows and where they are, without picking one", () => {
    expect(rowOf(formula([manifest({ kind: "SERIES", columns: ["index", "t_utc_ms", "value"], rows_count: 3, inline_rows: [{ index: 0, t_utc_ms: null, value: "1" }] })]))).toMatchObject({ v: "seven · series · 3 rows · Open code shows them" });
  });
  it("a result that was not persisted says why", () => {
    expect(rowOf(formula([manifest({ state: "NOT_PERSISTED", inline_rows: null, not_persisted_reason: "TIMED_OUT" as AiNativeArtifactManifest["not_persisted_reason"] })]))).toMatchObject({ v: "seven · not persisted · TIMED_OUT", absent: true });
  });
  it("no artifact: running reads not yet, a terminal attempt reads none", () => {
    expect(rowOf(formula([], { status: "RUNNING", attempts: [attempt({ status: "RUNNING" })] }))).toMatchObject({ v: "not produced yet", absent: true });
    expect(rowOf(formula([], { status: "FAILED", attempts: [attempt({ status: "FAILED" })] }))).toMatchObject({ v: "none · no output produced", absent: true });
  });
  it("other kinds have no result row", () => {
    expect(rowOf(analysisDoc())).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ #6 */

describe("#6 the session on 01 lists its analyses", () => {
  const list = () => document.querySelector("[data-session-analyses]") as HTMLElement | null;

  it("each analysis of the session reads its id, kind, status and question, and opens 02", async () => {
    serve((url) => (url.includes("/analyses") ? json(200, analysesPage([{ analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", kind: "FORMULA", question: "does it add up", status: "SUCCEEDED" }])) : undefined));
    mountAt(sessionPath(SID));
    await waitFor(() => expect(list()).not.toBeNull());
    const row = await waitFor(() => {
      const found = list()?.querySelector("[data-session-analysis='an_aaaaaaaaaaaaaaaaaaaa']");
      if (!found) throw new Error("row not drawn");
      return found as HTMLElement;
    });
    expect(row.textContent).toContain("FORMULA");
    expect(row.textContent).toContain("SUCCEEDED");
    expect(row.textContent).toContain("does it add up");
    expect(within(list() as HTMLElement).getByRole("button", { name: "Open on 02 Write" })).toBeTruthy();
  });
  it("a session with no analysis draws nothing", async () => {
    serve((url) => (url.includes("/analyses") ? json(200, analysesPage([])) : undefined));
    mountAt(sessionPath(SID));
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(calls.some((call) => call.url.includes("/analyses"))).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(list()).toBeNull();
  });
  it("a refused list says so instead of reading as none", async () => {
    serve((url) => (url.includes("/analyses") ? json(503, { error: { code: "AI_NATIVE_UNAVAILABLE", message: "not now" }, request_id: "r" }) : undefined));
    mountAt(sessionPath(SID));
    await waitFor(() => expect(list()?.textContent).toContain("analyses · not read"));
  });
  it("no session: no read at all", async () => {
    serve();
    mountAt(`${AI_NATIVE_ROOT}/start`);
    await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
    expect(calls.some((call) => call.url.includes("/analyses"))).toBe(false);
  });
});

/* ------------------------------------------------------------------ #9 */

describe("#9 with no source 02 and 03 draw the same toolbar states", () => {
  const tools = () => screen.getByRole("group", { name: "Editor toolbar" });
  const reason = (name: string) => {
    const button = within(tools()).getByRole("button", { name }) as HTMLButtonElement;
    return { disabled: button.disabled, line: document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent ?? null, kind: document.getElementById(button.getAttribute("aria-describedby") ?? "")?.getAttribute("data-reason-kind") ?? null };
  };

  it("02: Check, Update chart and Review changes are disabled, each with its reason in the page", async () => {
    serve();
    mountAt(writePath(SID));
    await waitFor(() => expect(reason("Check")).toMatchObject({ line: `Check · ${DOCK_NO_SOURCE.check}`, kind: "SOURCE_INVALID" }));
    for (const name of ["Check", "Update chart", "Review changes"]) expect(reason(name).disabled).toBe(true);
    expect(reason("Update chart")).toMatchObject({ line: `Update chart · ${DOCK_NO_SOURCE.update}`, kind: "SOURCE_INVALID" });
    expect(reason("Review changes")).toMatchObject({ line: `Review changes · ${DOCK_NO_SOURCE.review}`, kind: "SOURCE_INVALID" });
  });
  it("02 cold entry reads the same", async () => {
    serve();
    mountAt(AI_NATIVE_WRITE);
    await waitFor(() => tools());
    expect(reason("Check").disabled).toBe(true);
  });
  it("03: the same three are disabled, each with the same no-source reason and kind", async () => {
    serve();
    mountAt(refinePath(SID));
    await waitFor(() => expect(reason("Check").kind).toBe("SOURCE_INVALID"));
    for (const name of ["Check", "Update chart", "Review changes"]) expect(reason(name)).toMatchObject({ disabled: true, kind: "SOURCE_INVALID" });
    expect(reason("Check").line).toBe(`Check · ${DOCK_NO_SOURCE.check}`);
    expect(reason("Update chart").line).toBe(`Update chart · ${DOCK_NO_SOURCE.update}`);
    expect(reason("Review changes").line).toBe(`Review changes · ${DOCK_NO_SOURCE.review}`);
  });
  it("03 cold entry reads the same", async () => {
    serve();
    mountAt(AI_NATIVE_REFINE);
    await waitFor(() => tools());
    expect(reason("Check").disabled).toBe(true);
  });
});

/* ------------------------------------------------------------------ S12-P13 · 03 */

describe("S12-P13 · 03 reasons and the expired gate line", () => {
  it("an expired receipt leads with expired; the old result reads as what it was", () => {
    const line = gateLine({ view: "expired", validation: r3Validation("PASS", { expired: true }), dr: DR(2), selected: null, checkedRevisionId: null });
    expect(line.tone).toBe("plain");
    expect(line.text).toMatch(/expired \d\d:\d\dZ · was 7 PASS · all_pass true/);
    expect(line.text.indexOf("expired")).toBeLessThan(line.text.indexOf("7 PASS"));
  });
  it("a live receipt keeps its line", () => {
    const line = gateLine({ view: "checked", validation: r3Validation("PASS"), dr: DR(2), selected: null, checkedRevisionId: null });
    expect(line.text).toContain("7 PASS · all_pass true · expires");
    expect(line.text).not.toContain("was 7 PASS");
    expect(R3_EXPIRES).toBeGreaterThan(0);
  });
  it("the header CTA reason carries its kind", async () => {
    serve();
    mountAt(refinePath(SID));
    await waitFor(() => expect(document.querySelector("#an-refine-cta-reason")?.getAttribute("data-reason-kind")).toBe("SOURCE_INVALID"));
  });
  it("#11 the chip keeps the hi-fi word; its title says whose confirmation it waits for", () => {
    const chip = headerChip("checked", true);
    expect(chip.label).toBe("awaiting approval");
    expect(chip.title).toContain("your own confirmation");
  });
});

/* ------------------------------------------------------------------ #13 */

describe("#13 04 data inputs offer what the dataset catalog publishes", () => {
  const blank = { dataset_id: "", symbol: "", timeframe: "" };
  function Fields({ values, onEdit }: { values: typeof blank; onEdit: (field: keyof typeof blank, value: string) => void }) {
    const choices = useDatasetChoices("usr_p30a", "w", true);
    return <PlanDataFields values={values} onEdit={onEdit} attribute="data-plan-input" choices={choices} />;
  }
  const draw = (values: typeof blank, onEdit: (field: keyof typeof blank, value: string) => void = () => undefined) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <Fields values={values} onEdit={onEdit} />
      </QueryClientProvider>,
    );
  };
  const options = (field: string) => {
    const input = document.querySelector(`[data-plan-input='${field}']`) as HTMLInputElement;
    const list = input.getAttribute("list");
    return list ? [...(document.getElementById(list)?.querySelectorAll("option") ?? [])].map((option) => option.getAttribute("value")) : null;
  };

  it("the three fields stay typed inputs; the datasets are offered once read", async () => {
    serve();
    const edits: string[] = [];
    draw(blank, (field, value) => edits.push(`${field}=${value}`));
    await waitFor(() => expect(options("dataset_id")).toEqual(["crypto-binance-1m"]));
    fireEvent.change(document.querySelector("[data-plan-input='symbol']") as HTMLInputElement, { target: { value: "ANY" } });
    expect(edits).toEqual(["symbol=ANY"]);
  });
  it("symbols and clocks follow the dataset in the field", async () => {
    serve();
    draw({ ...blank, dataset_id: "crypto-binance-1m" });
    await waitFor(() => expect(options("symbol")).toEqual(["BTCUSDT", "ETHUSDT"]));
    expect(options("timeframe")).toEqual(["1h", "4h"]);
  });
  it("a dataset the catalog does not name offers no symbols and says so", async () => {
    serve();
    draw({ ...blank, dataset_id: "other" });
    await waitFor(() => expect(options("dataset_id")).toEqual(["crypto-binance-1m"]));
    expect(options("symbol")).toEqual([]);
    expect(document.querySelector("[data-plan-data-note]")?.textContent).toContain("other is not in the dataset catalog");
  });
  it("an unreadable catalog keeps the fields and says the choices were not read", async () => {
    serve((url) => (url.startsWith("/api/v1/research/datasets") ? json(503, { error: { code: "X", message: "no" }, request_id: "r" }) : undefined));
    draw(blank);
    await waitFor(() => expect(document.querySelector("[data-plan-data-note]")?.textContent).toContain("choices not read"));
    expect(document.querySelector("[data-plan-input='dataset_id']")).not.toBeNull();
  });
});

/* ------------------------------------------------------------------ #14 */

describe("#14 an experiment keeps its label across plan revisions", () => {
  it("with no published ordinal the plan revision never reads as an experiment number", () => {
    expect(experimentLabel(undefined, { seq: 1 })).toBe("Experiment · rev 1");
    expect(experimentLabel(undefined, { seq: 2 })).toBe("Experiment · rev 2");
  });
  it("a published ordinal is unchanged by a new revision", () => {
    expect(experimentLabel(3, { seq: 1 })).toBe(experimentLabel(3, { seq: 2 }));
  });
});

/* ------------------------------------------------------------------ #20 */

describe("#20 replies say in plain words when they are scripted", () => {
  const turn = (role: ConversationTurn["role"]) => ({ key: `t-${role}`, role, text: "hello", status: "DONE", atUtcMs: 1760000000000, attemptIndex: 1, continuation: false }) as unknown as ConversationTurn;
  const note = () => document.querySelector("[data-scripted-note]");

  it("a TEST_ADAPTER turn says no AI model wrote it", () => {
    render(<TurnMessage turn={turn("AGENT")} runtimeLabel="TEST_ADAPTER" />);
    expect(note()?.textContent).toBe("scripted reply · test adapter · no AI model wrote this");
  });
  it("a real provider turn and a person's turn say nothing of the kind", () => {
    render(
      <>
        <TurnMessage turn={turn("AGENT")} runtimeLabel="REAL_PROVIDER" />
        <TurnMessage turn={turn("USER")} runtimeLabel="TEST_ADAPTER" />
      </>,
    );
    expect(note()).toBeNull();
  });
});

/* ------------------------------------------------------------------ #23 #24 */

describe("#23 sessions get a name from the first message", () => {
  it("the first line, whitespace closed up, at most 80 characters", () => {
    expect(sessionTitleOf("  Why does the gate\n\nfire late?  ")).toBe("Why does the gate");
    expect(sessionTitleOf(`${"x".repeat(100)} tail`)).toBe("x".repeat(80));
    expect(sessionTitleOf("two   spaces")).toBe("two spaces");
  });
  it("the first Send carries it on the create", async () => {
    let created: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = (init?.method ?? "GET").toUpperCase();
        if (url === `${API}/sessions` && method === "POST") {
          created = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return json(500, { error: { code: "X", message: "stop" }, request_id: "r" });
        }
        if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
        if (url.startsWith(`${API}/sessions`)) return json(200, listPage([]));
        return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
      }),
    );
    mountAt(`${AI_NATIVE_ROOT}/start`);
    const box = (await screen.findByRole("textbox", { name: "Message" })) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Why does the gate fire late?" } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(created).not.toBeNull());
    expect(created).toMatchObject({ title: "Why does the gate fire late?" });
  });
});

describe("#24 a Resume row reflects the session's draft, analyses and plan", () => {
  const axes = (patch: Partial<SnapshotAxes>) => ({ ...snapshot().axes, ...patch }) as SnapshotAxes;
  type PlanAxis = NonNullable<SnapshotAxes["plan"]>;
  const plan = (compilation_status: PlanAxis["compilation_status"]): PlanAxis => ({ experiment_id: "exp_aaaaaaaaaaaaaaaaaaaa", plan_revision_id: "plr_aaaaaaaaaaaaaaaaaaaa", seq: 2, compilation_status, derived: "CURRENT" }) as PlanAxis;
  const draft = { draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", head_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa", head_seq: 3, head_digest: "sha256:0", registration: { state: "NOT_REGISTERED", alpha_version_id: null } } as NonNullable<SnapshotAxes["draft"]>;
  const facts = (over: Partial<ResumeFacts>): ResumeFacts => ({ snapshot: null, analyses: null, ...over });

  it("the draft, its validation, the plan and the analyses each get their own row, from the server's values", () => {
    const rows = resumeRows(
      facts({
        snapshot: snapshot({ axes: axes({ draft, draft_validation: "NOT_CHECKED", plan: plan("INCOMPLETE"), run: null }) }),
        analyses: { kind: "listed", count: 2, complete: true, newest: "SUCCEEDED" },
      }),
    );
    expect(rows.map((row) => row.k)).toEqual(["draft", "plan", "analysis"]);
    expect(rows[0]).toMatchObject({ value: "NOT_CHECKED", note: `${draft.draft_id} · rev 3 · NOT_REGISTERED` });
    expect(rows[1]).toMatchObject({ value: "INCOMPLETE", note: "rev 2" });
    expect(rows[2]).toMatchObject({ value: "SUCCEEDED", note: "2 in this session" });
  });
  it("a bound run and an approval state read verbatim; NONE and UNBOUND add no noise", () => {
    const rows = resumeRows(facts({ snapshot: snapshot({ axes: axes({ run: { run_id: "run_a", link_verified: true }, evidence: "PENDING", approval: "EXPIRED" }) }) }));
    expect(rows.map((row) => `${row.k} ${row.value}`)).toEqual(["approval EXPIRED", "run run_a", "evidence PENDING"]);
    expect(resumeRows(facts({ snapshot: snapshot() }))).toEqual([]);
  });
  it("a page cut by the server says the count is partial", () => {
    expect(resumeRows(facts({ analyses: { kind: "listed", count: 25, complete: false, newest: "RUNNING" } }))[0]).toMatchObject({ value: "RUNNING", note: "25 read · more exist" });
  });
  it("next step: an incomplete plan points at 04 only when nothing more urgent is open", () => {
    const incomplete = { plan: plan("INCOMPLETE") };
    expect(nextStep(session({ task_state: "WAITING_INPUT" }), incomplete)).toBe("resolve the plan's missing inputs · 04 Verify");
    expect(nextStep(session({ task_state: "COMPLETED" }), incomplete)).toBe("resolve the plan's missing inputs · 04 Verify");
    expect(nextStep(session({ task_state: "RUNNING" }), incomplete)).toBe("agent working · read Activity");
    expect(nextStep(session({ task_state: "WAITING_INPUT", counts: { turns: 1, tasks_active: 1, interactions_awaiting: 1 } }), incomplete)).toBe("answer the open question");
    expect(nextStep(session({ task_state: "WAITING_INPUT" }), { plan: plan("READY_TO_APPROVE") })).toBe("your turn");
    expect(nextStep(session({ task_state: "WAITING_INPUT" }), { plan: { ...plan("INCOMPLETE"), derived: "SUPERSEDED" } })).toBe("your turn");
    expect(nextStep(session({ task_state: "WAITING_INPUT" }))).toBe("your turn");
  });

  const rowEl = (id: string) => document.querySelector(`[data-resume] tr[data-session='${id}']`) as HTMLElement;

  it("00 draws them, and an untitled session reads its draft instead of an id alone", async () => {
    const snap = snapshot({ axes: axes({ draft, draft_validation: "NOT_CHECKED", plan: plan("INCOMPLETE") }) });
    serve((url, method) => {
      if (url.includes("/analyses")) return json(200, analysesPage([{ analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", kind: "FORMULA", question: "q", status: "SUCCEEDED" }]));
      if (url.includes("/snapshot")) return json(200, snap);
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session({ title: null, task_state: "WAITING_INPUT" })]));
      return undefined;
    });
    mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(rowEl(SID)?.querySelector("[data-resume-row='plan']")?.textContent).toContain("INCOMPLETE"));
    expect(rowEl(SID).querySelector("[data-resume-row='draft']")?.textContent).toContain("NOT_CHECKED");
    expect(rowEl(SID).querySelector("[data-resume-row='analysis']")?.textContent).toContain("1 in this session");
    expect(rowEl(SID).textContent).toContain("resolve the plan's missing inputs · 04 Verify");
    expect(rowEl(SID).querySelector("[data-resume-name]")?.textContent).toBe(`draft ${draft.draft_id}`);
    expect(calls.filter((call) => call.method !== "GET" && !call.url.includes("/loop"))).toEqual([]);
  });
  it("only the newest rows are read; the rest say so, nothing is guessed", async () => {
    const many = Array.from({ length: RESUME_ROW_READS + 2 }, (_, index) => session({ session_id: `ses_${String(index).padStart(20, "a")}`, title: `row ${index}` }));
    serve((url, method) => {
      if (url.includes("/analyses")) return json(200, analysesPage([]));
      if (url.startsWith(`${API}/sessions`) && method === "GET" && !url.includes("/snapshot")) return json(200, listPage(many));
      return undefined;
    });
    mountAt(AI_NATIVE_ROOT);
    const last = many[many.length - 1].session_id;
    await waitFor(() => expect(rowEl(last)).not.toBeNull());
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/snapshot")).length).toBe(RESUME_ROW_READS));
    expect(rowEl(last).querySelector("[data-resume-unread]")?.textContent).toBe("draft, plan and analyses not read here · open the session");
  });
  it("a refused row read says so and keeps the row", async () => {
    serve((url, method) => {
      if (url.includes("/snapshot")) return json(503, { error: { code: "AI_NATIVE_UNAVAILABLE", message: "not now" }, request_id: "r" });
      if (url.includes("/analyses")) return json(200, analysesPage([]));
      if (url.startsWith(`${API}/sessions`) && method === "GET") return json(200, listPage([session({ session_id: SID_B })]));
      return undefined;
    });
    mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(rowEl(SID_B)?.querySelector("[data-resume-unread]")?.textContent).toContain("not read"));
  });
  it("Your work says what `needs action` counts", async () => {
    serve((url) =>
      url.includes("/loop/summary")
        ? json(200, { schema_version: "ai_native.loop_summary.v1", workspace_id: "ws1", scope: "ACTOR", sessions: { total: 1, active: 1 }, jobs: { analyses: 0, previews: 0, experiment_nodes: 0, experiment_nodes_unobserved: 0 }, approvals: { analysis_approvals: 0, plans_ready: 0 }, attention: { failed: 0, expired: 0, needs_action: 0 }, absent: [], as_of_utc_ms: 1760000000000 })
        : undefined,
    );
    mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(document.querySelector("[data-loop-note='needs-action']")?.textContent).toBe("needs action · open questions and suggestions, and runs with an unknown outcome · a draft or plan in progress shows on its Resume row"));
  });
});

/* ------------------------------------------------------------------ independent review of P30 (REVIEW.md items 5, 6, 7, 8, 11) */

const never = () => new Promise<Response>(() => undefined);
const unavailable = (message: string, code = "AI_NATIVE_UNAVAILABLE") => json(503, { error: { code, message }, request_id: "r" });
const axisDraft = { draft_id: "dft_aaaaaaaaaaaaaaaaaaaa", head_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa", head_seq: 3, head_digest: "sha256:0", registration: { state: "NOT_REGISTERED", alpha_version_id: null } } as NonNullable<SnapshotAxes["draft"]>;
const withDraft = () => snapshot({ axes: { ...snapshot().axes, draft: axisDraft } });
const toolbar = () => screen.getByRole("group", { name: "Editor toolbar" });
const toolState = (name: string) => {
  const button = within(toolbar()).getByRole("button", { name }) as HTMLButtonElement;
  const line = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  return { disabled: button.disabled, line: line?.textContent ?? null, kind: line?.getAttribute("data-reason-kind") ?? null };
};

describe("review 5 · 03 keeps a known draft's own state in the dock", () => {
  it("still reading: the tools and the header say so, never no source", async () => {
    serve((url) => (url.includes("/drafts/") ? never() : undefined), withDraft());
    mountAt(refinePath(SID));
    await waitFor(() => expect(toolState("Check")).toEqual({ disabled: true, line: `Check · ${DOCK_DRAFT_READING}`, kind: "PRECONDITION" }));
    expect(toolState("Review changes")).toEqual({ disabled: true, line: `Review changes · ${DOCK_DRAFT_READING}`, kind: "PRECONDITION" });
    expect(toolbar().textContent).not.toContain("no source");
    expect(document.querySelector("#an-refine-cta-reason")?.textContent).toBe(DOCK_DRAFT_READING);
    expect(document.querySelector("#an-refine-cta-reason")?.getAttribute("data-reason-kind")).toBe("PRECONDITION");
  });
  it("refused: the refusal's words with a kind of their own", async () => {
    serve((url) => (url.includes("/drafts/") ? unavailable("the draft store is down") : undefined), withDraft());
    mountAt(refinePath(SID));
    await waitFor(() => expect(toolState("Check").kind).toBe("UPSTREAM"));
    expect(toolState("Check").line).toContain(toAiNativeRefusal(new PortalApiError("x", 503, "AI_NATIVE_UNAVAILABLE", null)).message);
    expect(toolState("Review changes").kind).toBe("UPSTREAM");
    expect(toolbar().textContent).not.toContain("no source");
  });
  it("switched off: the dock reads NOT_ENABLED with the header, not SOURCE_INVALID", async () => {
    serve((url) => (url.includes("/drafts/") ? json(404, { error: { code: "AI_NATIVE_DRAFTS_NOT_ENABLED", message: "drafts are off here" }, request_id: "r" }) : undefined), withDraft());
    mountAt(refinePath(SID));
    await waitFor(() => expect(toolState("Check").kind).toBe("NOT_ENABLED"));
    expect(toolState("Check").line).toContain("switched");
    expect(document.querySelector("#an-refine-cta-reason")?.getAttribute("data-reason-kind")).toBe("NOT_ENABLED");
  });
  it("the snapshot still reading: no draft is known yet, so nothing says no source", async () => {
    serve((url) => (url.includes("/snapshot") ? never() : undefined));
    mountAt(refinePath(SID));
    await waitFor(() => toolbar());
    expect(toolState("Check")).toMatchObject({ disabled: true, line: `Check · ${DOCK_SESSION_WAIT}`, kind: "PRECONDITION" });
    expect(toolbar().textContent).not.toContain("no source");
  });
});

describe("review 6 · 02 while the snapshot reads", () => {
  it("Check stays the route it is, and no tool says no source", async () => {
    serve((url) => (url.includes("/snapshot") ? never() : undefined));
    mountAt(writePath(SID));
    await waitFor(() => toolbar());
    expect(toolState("Check")).toMatchObject({ line: null, kind: null });
    expect(toolState("Update chart")).toMatchObject({ disabled: true, line: `Update chart · ${DOCK_SESSION_WAIT}`, kind: "PRECONDITION" });
    expect(toolState("Review changes")).toMatchObject({ disabled: true, line: `Review changes · ${DOCK_SESSION_WAIT}`, kind: "PRECONDITION" });
    expect(toolbar().textContent).not.toContain("no source");
  });
  it("a known draft still reading: Update chart says that, not no source", async () => {
    serve((url) => (url.includes("/drafts/") ? never() : undefined), withDraft());
    mountAt(writePath(SID));
    await waitFor(() => expect(toolState("Update chart")).toMatchObject({ disabled: true, line: `Update chart · ${DOCK_DRAFT_READING}`, kind: "PRECONDITION" }));
    expect(toolbar().textContent).not.toContain("no source");
  });
});

describe("review 7 · a Resume row tells its reads apart", () => {
  const row = () => document.querySelector(`[data-resume] tr[data-session='${SID}']`) as HTMLElement;
  const analysisRow = () => row()?.querySelector("[data-resume-row='analysis']") as HTMLElement | null;
  const listOf = (session_: ReturnType<typeof session>) => json(200, listPage([session_]));

  it("the words differ for refused, pending and zero", () => {
    const rowOf = (analyses: ResumeFacts["analyses"]) => resumeRows({ snapshot: null, analyses })[0];
    expect(rowOf({ kind: "reading" })).toMatchObject({ k: "analysis", value: "reading" });
    expect(rowOf({ kind: "refused", reason: "not now" })).toMatchObject({ k: "analysis", value: "not read", note: "not now" });
    expect(rowOf({ kind: "listed", count: 0, complete: true, newest: null })).toMatchObject({ k: "analysis", value: "none", note: "no analysis in this session" });
  });
  it("a refused list draws its reason on the row", async () => {
    serve((url, method) => {
      if (url.includes("/analyses")) return unavailable("the analysis store is down");
      if (url.includes("/snapshot")) return json(200, snapshot());
      return url.startsWith(`${API}/sessions`) && method === "GET" ? listOf(session()) : undefined;
    });
    mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(analysisRow()?.textContent).toContain("not read"));
    expect(analysisRow()?.textContent).toContain(toAiNativeRefusal(new PortalApiError("x", 503, "AI_NATIVE_UNAVAILABLE", null)).message);
  });
  it("a pending list reads as reading, zero analyses as none", async () => {
    serve((url, method) => {
      if (url.includes("/analyses")) return never();
      if (url.includes("/snapshot")) return json(200, snapshot());
      return url.startsWith(`${API}/sessions`) && method === "GET" ? listOf(session()) : undefined;
    });
    const first = mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(analysisRow()?.textContent).toContain("reading"));
    first.unmount();
    serve((url, method) => {
      if (url.includes("/analyses")) return json(200, analysesPage([]));
      if (url.includes("/snapshot")) return json(200, snapshot());
      return url.startsWith(`${API}/sessions`) && method === "GET" ? listOf(session()) : undefined;
    });
    mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(analysisRow()?.textContent).toContain("no analysis in this session"));
  });
  it("while its snapshot reads, a row says so and an untitled one is not called untitled", async () => {
    serve((url, method) => {
      if (url.includes("/snapshot")) return never();
      if (url.includes("/analyses")) return json(200, analysesPage([]));
      return url.startsWith(`${API}/sessions`) && method === "GET" ? listOf(session({ title: null })) : undefined;
    });
    mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(row()?.querySelector("[data-resume-reading]") ?? null).not.toBeNull());
    expect(row().querySelector("[data-resume-name]")?.textContent).toBe("reading the session…");
    expect(row().textContent).not.toContain("untitled");
  });
  it("a read that names nothing still ends as untitled", async () => {
    serve((url, method) => {
      if (url.includes("/snapshot")) return json(200, snapshot());
      if (url.includes("/analyses")) return json(200, analysesPage([]));
      return url.startsWith(`${API}/sessions`) && method === "GET" ? listOf(session({ title: null })) : undefined;
    });
    mountAt(AI_NATIVE_ROOT);
    await waitFor(() => expect(row()?.querySelector("[data-resume-name]")?.textContent).toBe("untitled · no title set"));
    expect(row().querySelector("[data-resume-reading]")).toBeNull();
  });
});

describe("review 8 · Resume facts follow the revision the list reports", () => {
  const wrapper = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
  it("a newer list revision reads the snapshot and the analyses again; the old facts never sit beside it", async () => {
    const axisOf = (status: "DRAFT" | "INCOMPLETE") => ({ experiment_id: "exp_aaaaaaaaaaaaaaaaaaaa", plan_revision_id: "plr_aaaaaaaaaaaaaaaaaaaa", seq: 1, compilation_status: status, derived: "CURRENT" }) as NonNullable<SnapshotAxes["plan"]>;
    let snap = snapshot({ axes: { ...snapshot().axes, plan: axisOf("DRAFT") } });
    serve((url) => {
      if (url.includes("/snapshot")) return json(200, snap);
      if (url.includes("/analyses")) return json(200, analysesPage([]));
      return undefined;
    });
    const hook = renderHook(({ revision }: { revision: number }) => useResumeRead("usr_p30a", "w", SID, true, revision), { wrapper: wrapper(), initialProps: { revision: 4 } });
    await waitFor(() => expect(hook.result.current.kind).toBe("read"));
    const reads = () => calls.filter((call) => call.url.includes("/snapshot")).length;
    const lists = () => calls.filter((call) => call.url.includes("/analyses")).length;
    await waitFor(() => expect(lists()).toBe(1));
    expect(reads()).toBe(1);

    snap = snapshot({ snapshot_revision: 5, axes: { ...snapshot().axes, plan: axisOf("INCOMPLETE") } });
    hook.rerender({ revision: 5 });
    expect(hook.result.current.kind).toBe("reading");
    await waitFor(() => {
      const current = hook.result.current;
      expect(current.kind === "read" ? current.facts.snapshot?.axes.plan?.compilation_status : null).toBe("INCOMPLETE");
    });
    expect(reads()).toBe(2);
    await waitFor(() => expect(lists()).toBe(2));
  });
});

describe("review 11 · one analyses read per open of 01", () => {
  const mountList = (client: QueryClient, revision: number | null) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionAnalyses actor="usr_p30a" workspaceKey="w" sessionId={SID} revision={revision} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const reads = () => calls.filter((call) => call.url.includes("/analyses")).length;
  const list = () => analysesPage([{ analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", kind: "FORMULA", question: "q", status: "SUCCEEDED" }]);

  it("a snapshot already held does not send the read twice; a newer revision reads again", async () => {
    serve((url) => (url.includes("/analyses") ? json(200, list()) : undefined));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(mountList(client, 4));
    await waitFor(() => expect(document.querySelector("[data-session-analyses]")).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reads()).toBe(1);
    view.rerender(mountList(client, 5));
    await waitFor(() => expect(reads()).toBe(2));
  });
  it("the snapshot arriving after mount is not a new revision", async () => {
    serve((url) => (url.includes("/analyses") ? json(200, list()) : undefined));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(mountList(client, null));
    await waitFor(() => expect(document.querySelector("[data-session-analyses]")).not.toBeNull());
    expect(reads()).toBe(1);
    view.rerender(mountList(client, 4));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reads()).toBe(1);
  });
  it("opening 01 on a session reads the list once", async () => {
    serve((url) => (url.includes("/analyses") ? json(200, list()) : undefined));
    mountAt(sessionPath(SID));
    await waitFor(() => expect(document.querySelector("[data-session-analyses]")).not.toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(reads()).toBe(1);
  });
});

describe("S12-P30E: a draft read that failed is typed by who failed", () => {
  const wait = (error: unknown) => dockSourceWait({ draftId: "drf_1", draftHeld: false, sessionId: SID, snapshotHeld: true, draftRefusal: toAiNativeRefusal(error) });
  it("a request that did not reach the server is the far side's, not a step the person can take", () => {
    expect(wait(new TypeError("Failed to fetch"))).toEqual({ reason: "The request did not reach the server.", kind: "UPSTREAM" });
  });
  it("the server's own refusal stays not permitted", () => {
    expect(wait(new PortalApiError("gone", 404, "AI_NATIVE_DRAFT_NOT_FOUND", null))?.kind).toBe("NOT_PERMITTED");
  });
});
