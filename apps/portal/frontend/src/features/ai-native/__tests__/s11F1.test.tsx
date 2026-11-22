/**
 * S11-F1 · 01 `Edit brief` (the server's brief revision write), the Context
 * `brief` / `level` rows (snapshot `axes.effort_level`) and 05 `Compare with
 * baseline` (the comparability read), on the published samples
 * (`packages/contracts/ai-native/briefs|baseline/samples`), served as the
 * server would.
 *
 * Proves: the card draws the head revision (typed `not set`, never a dash);
 * `Edit brief` is the server's `brief.save` affordance (no session, a refused
 * read or a disabled affordance say why); a save sends the four fields against
 * the revision read and the card redraws only from the re-read; an unchanged
 * form sends nothing; a moved brief keeps the typed text and names the current
 * revision; the level row names its source or its typed absence; Compare reads
 * once for the readout's scope and draws facts, never a metric.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeBaselineComparability, AiNativeBrief, AiNativeBriefSaveResult, AiNativeEffortLevel } from "../api/types";
import { BaselineDrawer, baselineLine, COMPARE_BASELINE_DOES, factLine } from "../screens/BaselineCompare";
import { BriefCard } from "../screens/BriefCard";
import { BRIEF_NOT_WRITABLE } from "../state/axes";
import { BRIEF_UNCHANGED, briefChip, briefContextRow, briefValue, fieldsOf, levelContextRow, sameAsHead, useSessionBrief } from "../state/brief";
import { continuationLine } from "../state/verifyContinuation";
import { json, listPage, RUN_A, s7Fixture, session, snapshot, SID, type ReadFixture } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const API = "/api/v1/quantbt/ai-native";
const CONTRACTS = join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native");
type Sample = { responses: Record<string, unknown>; error?: { status: number; body: unknown } };
const sample = (family: "briefs" | "baseline", name: string) => JSON.parse(readFileSync(join(CONTRACTS, family, "samples", `${name}.json`), "utf8")) as Sample;
/** A sample's brief rebound to this test's session id (the sample ids are those of the run that wrote it). */
const briefOf = (name: string): AiNativeBrief => ({ ...(sample("briefs", name).responses.aiNativeSessionBriefGetV1 as AiNativeBrief), session_id: SID });
const baselineOf = (name: string) => sample("baseline", name).responses.aiNativeBaselineComparabilityGetV1 as AiNativeBaselineComparability;
const saved = () => sample("briefs", "brief-two-revisions").responses.aiNativeSessionBriefSaveV1 as AiNativeBriefSaveResult;
const conflict = () => sample("briefs", "brief-two-revisions").error!;

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Handler = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;

function serve(handler: Handler) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      return handler(url, method, body) ?? json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "x" }, request_id: "r" });
    }),
  );
}
const briefGets = () => calls.filter((call) => call.method === "GET" && call.url === `${API}/sessions/${SID}/brief`);
const briefPosts = () => calls.filter((call) => call.method === "POST" && call.url === `${API}/sessions/${SID}/brief/revisions`);

function Row({ k, v, absent, title }: { k: string; v: string; absent?: boolean; title?: string; width?: number }) {
  return (
    <div data-row={k} data-absent={absent ? "true" : "false"} title={title}>
      {v}
    </div>
  );
}

function Card({ sessionId, announce }: { sessionId: string | null; announce: (line: string) => void }) {
  const read = useSessionBrief("usr_memory_a", "ws1", sessionId);
  return <BriefCard dataLabel={null} sessionId={sessionId} read={read} announce={announce} Row={Row} draftEntries={{ template: null, blank: null }} />;
}

function renderCard(sessionId: string | null = SID) {
  const announce = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Card sessionId={sessionId} announce={announce} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return announce;
}
const row = (key: string) => document.querySelector(`[data-row="${key}"]`) as HTMLElement;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S11-F1 · brief and level selectors", () => {
  it("rows read the head (null = `not set`), the chip names the revision, an empty form field is null, unchanged is detected", () => {
    const head = briefOf("brief-two-revisions");
    const empty = briefOf("brief-empty");
    expect(briefValue(head, "keep_unchanged")).toEqual({ value: "not set", absent: true });
    expect(briefValue(head, "question")).toEqual({ value: head.head!.fields.question, absent: false });
    expect(briefValue(empty, "scope")).toEqual({ value: "not set", absent: true });
    expect([briefChip(head), briefChip(empty), briefChip(null)]).toEqual([{ label: "revision 2", tone: "teal" }, { label: "empty", tone: "grey" }, { label: "empty", tone: "grey" }]);
    const form = { question: `  ${head.head!.fields.question}  `, data: head.head!.fields.data ?? "", keep_unchanged: "   ", scope: head.head!.fields.scope ?? "" };
    expect(fieldsOf(form)).toEqual(head.head!.fields);
    expect(sameAsHead(head, fieldsOf(form))).toBe(true);
    expect(sameAsHead(empty, fieldsOf({ question: "", data: "", keep_unchanged: "", scope: "" }))).toBe(true);
    expect(sameAsHead(head, { ...head.head!.fields, scope: "other" })).toBe(false);
  });

  it("Context `brief`: no session, a refused read, in flight, empty and a head each say so; never a dash", () => {
    const head = briefOf("brief-two-revisions");
    expect(briefContextRow({ sessionId: null, brief: null, refusal: null })).toMatchObject({ value: "empty · no session yet", absent: true });
    expect(briefContextRow({ sessionId: SID, brief: null, refusal: { code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", message: "Not found." } }))
      .toMatchObject({ value: "NOT_READABLE · AI_NATIVE_CONTEXT_V1_NOT_ENABLED", absent: true });
    expect(briefContextRow({ sessionId: SID, brief: null, refusal: null })).toMatchObject({ value: "reading", absent: true });
    expect(briefContextRow({ sessionId: SID, brief: briefOf("brief-empty"), refusal: null })).toMatchObject({ value: "empty · not saved", absent: true });
    expect(briefContextRow({ sessionId: SID, brief: head, refusal: null })).toMatchObject({ value: `revision 2 · ${head.head!.fields.question}`, absent: false });
  });

  it("Context `level`: a level names its source (task kind or plan kind); an absence names why; never a guessed level", () => {
    const base = { task_id: "tsk_aaaaaaaaaaaaaaaaaaaa", plan_revision_id: null, absence: null } as const;
    const fromTask: AiNativeEffortLevel = { ...base, level: "E1", label: "exploratory analysis", source: "TASK_KIND", task_kind: "ANALYSIS" };
    const fromPlan: AiNativeEffortLevel = { ...base, level: "E4", label: "mini batch", source: "PLAN_KIND", task_kind: "EXPERIMENT", plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa" };
    const noTask: AiNativeEffortLevel = { level: null, label: null, source: null, task_id: null, task_kind: null, plan_revision_id: null, absence: "NO_TASK" };
    const noPlan: AiNativeEffortLevel = { ...noTask, task_id: base.task_id, task_kind: "EXPERIMENT", absence: "PLAN_NOT_STORED" };
    expect(levelContextRow(fromTask)).toMatchObject({ value: "E1 · exploratory analysis", absent: false });
    expect(levelContextRow(fromTask).title).toMatch(/the latest task's kind · ANALYSIS/);
    expect(levelContextRow(fromPlan)).toMatchObject({ value: "E4 · mini batch", absent: false });
    expect(levelContextRow(fromPlan).title).toMatch(/the head plan kind · pl_a/);
    expect(levelContextRow(noTask)).toMatchObject({ value: "NO_TASK · no task yet · nothing ran", absent: true });
    expect(levelContextRow(noPlan)).toMatchObject({ value: "PLAN_NOT_STORED · the EXPERIMENT task has no stored plan", absent: true });
  });
});

describe("S11-F1 · Q1-OBS-3 words", () => {
  it("names the membership stop in words beside its code", () => {
    const line = continuationLine({ continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa", experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", approval_id: null, plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa",
      seq: 1, state: "STOPPED", reason_code: "APPROVER_MEMBERSHIP_ENDED", next_node_id: null, started_at_utc_ms: 1, stopped_at_utc_ms: 2 });
    expect(line).toBe("continuation STOPPED · seq 1 · APPROVER_MEMBERSHIP_ENDED · the approving person is no longer a member (or rejoined since) · a member starts it again");
  });
});

describe("S11-F1 · 01 research brief card", () => {
  it("draws the head revision; Save sends the four fields against the revision read; the card redraws only from the re-read", async () => {
    let body = briefOf("brief-two-revisions");
    serve((url, method) => {
      if (url === `${API}/sessions/${SID}/brief/revisions` && method === "POST") {
        body = { ...body, seq: 3, etag: "\"an-brief-3\"", head: { ...body.head!, seq: 3, fields: { ...body.head!.fields, scope: "two windows" } } };
        return json(201, { ...saved(), revision: { ...saved().revision, seq: 3 } });
      }
      if (url === `${API}/sessions/${SID}/brief`) return json(200, body, { ETag: body.etag });
      return undefined;
    });
    const announce = renderCard();
    await waitFor(() => expect(document.querySelector("[data-brief-card]")?.getAttribute("data-brief-seq")).toBe("2"));
    const head = briefOf("brief-two-revisions").head!;
    expect(row("question").textContent).toBe(head.fields.question);
    expect([row("keep unchanged").textContent, row("keep unchanged").getAttribute("data-absent")]).toEqual(["not set", "true"]);
    expect(screen.getByText("revision 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit brief" }));
    const dialog = screen.getByRole("dialog");
    expect((dialog.querySelector('[data-brief-field="question"]') as HTMLTextAreaElement).value).toBe(head.fields.question);
    // Unchanged: nothing is sent.
    fireEvent.click(within(dialog).getByRole("button", { name: "Save brief" }));
    expect(within(dialog).getByText(BRIEF_UNCHANGED)).toBeTruthy();
    expect(briefPosts()).toHaveLength(0);

    fireEvent.change(dialog.querySelector('[data-brief-field="scope"]') as HTMLTextAreaElement, { target: { value: "  two windows " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save brief" }));
    await waitFor(() => expect(briefPosts()).toHaveLength(1));
    const sent = briefPosts()[0]!.body!;
    expect(sent).toMatchObject({ expected_seq: 2, fields: { ...head.fields, scope: "two windows" } });
    expect(typeof sent.idempotency_key).toBe("string");
    await waitFor(() => expect(document.querySelector("[data-brief-card]")?.getAttribute("data-brief-seq")).toBe("3"));
    expect(row("scope").textContent).toBe("two windows");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(briefGets().length).toBeGreaterThanOrEqual(2);
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^brief saved · revision 3 · a saved brief is not pinned/));
  });

  it("a moved brief (409): the typed text is kept, the current revision is named and the brief is read again; the next try uses a new key", async () => {
    serve((url, method) => {
      if (url === `${API}/sessions/${SID}/brief/revisions` && method === "POST") return json(conflict().status, conflict().body);
      if (url === `${API}/sessions/${SID}/brief`) return json(200, briefOf("brief-two-revisions"));
      return undefined;
    });
    renderCard();
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit brief" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Edit brief" }));
    const dialog = screen.getByRole("dialog");
    const scope = dialog.querySelector('[data-brief-field="scope"]') as HTMLTextAreaElement;
    fireEvent.change(scope, { target: { value: "mine" } });
    const before = briefGets().length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save brief" }));
    const refusal = await within(dialog).findByText(/^not saved · AI_NATIVE_BRIEF_REVISION_CONFLICT/);
    expect(refusal.textContent).toMatch(/revision 2 is current · read again · your text is kept$/);
    expect(scope.value).toBe("mine");
    await waitFor(() => expect(briefGets().length).toBeGreaterThan(before));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save brief" }));
    await waitFor(() => expect(briefPosts()).toHaveLength(2));
    expect(briefPosts()[1]!.body!.idempotency_key).not.toBe(briefPosts()[0]!.body!.idempotency_key);
  });

  it("Edit brief says why it is disabled: no session (nothing read), a refused read (its code), the server's disabled affordance", async () => {
    serve(() => undefined);
    renderCard(null);
    expect(screen.getByText(`Edit brief · ${BRIEF_NOT_WRITABLE}`)).toBeTruthy();
    expect(calls.filter((call) => call.url.includes("/brief"))).toHaveLength(0);
    cleanup();

    serve((url) => (url === `${API}/sessions/${SID}/brief` ? json(404, { error: { code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", message: "Not found." }, request_id: "r" }) : undefined));
    renderCard();
    expect(await screen.findByText(/^Edit brief · AI_NATIVE_CONTEXT_V1_NOT_ENABLED/)).toBeTruthy();
    cleanup();

    const archived = briefOf("brief-empty");
    archived.available_actions = archived.available_actions.map((action) => ({ ...action, enabled: false, reason_code: "AI_NATIVE_REASON_NO_SESSION" }));
    serve((url) => (url === `${API}/sessions/${SID}/brief` ? json(200, archived) : undefined));
    renderCard();
    await waitFor(() => expect(document.querySelector("[data-brief-card]")?.getAttribute("data-brief-seq")).toBe("0"));
    expect(screen.getByRole("button", { name: "Edit brief" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(briefPosts()).toHaveLength(0);
  });

  it("01 with a session: the Context panel draws the brief row from the read and the level row from the snapshot's effort level", async () => {
    const level: AiNativeEffortLevel = { level: "E2", label: "semantics check", source: "TASK_KIND", task_id: "tsk_aaaaaaaaaaaaaaaaaaaa", task_kind: "AUTHORING", plan_revision_id: null, absence: null };
    const snap = snapshot({ axes: { ...snapshot().axes, effort_level: level } });
    const head = briefOf("brief-two-revisions");
    serve((url) => {
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "x", datasets: [] });
      if (url === `${API}/sessions/${SID}/brief`) return json(200, head);
      if (url.includes("/snapshot")) return json(200, snap);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session()]));
      return undefined;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/research/quantbt/ai-native/s/${SID}`]}>
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(document.querySelector("[data-brief-card]")?.getAttribute("data-brief-seq")).toBe("2"));
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const panel = await waitFor(() => {
      const element = document.querySelector("[data-context-panel]") as HTMLElement | null;
      expect(element?.textContent).toContain(`revision 2 · ${head.head!.fields.question}`);
      return element!;
    });
    expect(panel.textContent).toContain("E2 · semantics check");
  });
});

describe("S11-F1 · 05 Compare with baseline", () => {
  it("the dialog draws each pair's five facts, the differing facts and what is missing; NO_BASELINE says why; never a metric", () => {
    const notComparable = baselineOf("baseline-probe-not-comparable");
    expect(baselineLine(notComparable)).toBe("baseline comparability · NOT_COMPARABLE · 1 pair · differs: data, cost model");
    expect(baselineLine(baselineOf("baseline-no-baseline"))).toBe("baseline comparability · NO_BASELINE · NO_EXPERIMENT");
    expect(factLine(notComparable.pairs[0]!.facts[0]!)).toBe("lane · SAME · HISTORICAL vs HISTORICAL");
    render(<MemoryRouter><BaselineDrawer body={notComparable} runtime={null} onClose={() => undefined} /></MemoryRouter>);
    const pair = document.querySelector("[data-baseline-pair]") as HTMLElement;
    expect(pair.getAttribute("data-baseline-status")).toBe("NOT_COMPARABLE");
    expect([...pair.querySelectorAll("[data-baseline-fact]")].map((item) => [item.getAttribute("data-baseline-fact"), item.getAttribute("data-fact-state")])).toEqual([
      ["LANE", "SAME"], ["REVISION", "SAME"], ["WINDOW", "SAME"], ["DATA", "DIFFERENT"], ["COST_MODEL", "DIFFERENT"]]);
    expect(pair.querySelector("[data-baseline-differing]")?.textContent).toBe("differs · data, cost model · present apart, never ranked");
    expect(document.querySelector("[data-baseline-values]")?.textContent).toMatch(/^values NOT_COMPUTED · facts only/);
    expect(document.body.textContent).not.toMatch(/%|sharpe|return|drawdown|better|worse/i);
    cleanup();

    render(<MemoryRouter><BaselineDrawer body={baselineOf("baseline-batch-pairs")} runtime={null} onClose={() => undefined} /></MemoryRouter>);
    expect([...document.querySelectorAll("[data-baseline-pair]")].map((item) => item.getAttribute("data-baseline-status"))).toEqual(["INSUFFICIENT_BINDING", "COMPARABLE", "INSUFFICIENT_BINDING"]);
    expect(document.querySelector('[data-baseline-pair="w3"] [data-baseline-missing]')?.textContent).toBe("missing · baseline.evidence_revision");
    cleanup();

    render(<MemoryRouter><BaselineDrawer body={baselineOf("baseline-no-baseline")} runtime={null} onClose={() => undefined} /></MemoryRouter>);
    expect(document.querySelector("[data-baseline-absence]")?.getAttribute("data-baseline-absence")).toBe("NO_EXPERIMENT");
    expect(document.querySelectorAll("[data-baseline-pair]")).toHaveLength(0);
  });

  it("05 Actions: Compare with baseline reads once for the readout's scope, opens the dialog and says one line; a refusal names its code", async () => {
    const fixture = s7Fixture("available") as ReadFixture & { readout: { scope: { experiment_id: string | null; node_id: string | null }; etag: string } };
    let refuse = false;
    serve((url) => {
      const f = fixture;
      if (url.includes("/baseline-comparability")) {
        return refuse ? json(404, { error: { code: "AI_NATIVE_READOUT_NOT_ENABLED", message: "Not found." }, request_id: "r" }) : json(200, baselineOf("baseline-probe-not-comparable"));
      }
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(f.currentSource.status, f.currentSource.body);
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(f.hub.status, f.hub.body);
      if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(f.requestedSpec.status, f.requestedSpec.body);
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, { items: [], page: { has_more: false } });
      if (url.includes("/readout")) return json(200, f.readout, { ETag: f.readout.etag });
      if (url.includes("/exposures")) return json(200, f.exposures);
      if (url.includes("/profiles/")) return json(200, f.profile);
      if (url.includes("/snapshot")) return json(200, f.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      return json(200, listPage([session()]));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/research/quantbt/ai-native/read-results/${SID}`]}>
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(document.querySelector("[data-memory-readout]")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const button = document.querySelector("[data-compare-baseline]") as HTMLButtonElement;
    expect(button.getAttribute("title")).toBe(COMPARE_BASELINE_DOES);
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Compare with baseline" });
    const reads = calls.filter((call) => call.url.includes("/baseline-comparability"));
    expect(reads).toHaveLength(1);
    expect(reads[0]!.method).toBe("GET");
    const scope = fixture.readout.scope;
    const query = new URL(reads[0]!.url, "http://x").searchParams;
    expect([query.get("experiment_id"), query.get("node_id")]).toEqual([scope.experiment_id, scope.node_id]);
    expect(within(dialog).getByText(/^Compare with baseline · NOT_COMPARABLE/)).toBeTruthy();
    await waitFor(() => expect(document.querySelector("[data-live-region]")?.textContent).toBe("baseline comparability · NOT_COMPARABLE · 1 pair · differs: data, cost model"));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: /close/i }));

    refuse = true;
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(document.querySelector("[data-compare-baseline]") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector("[data-live-region]")?.textContent).toMatch(/^baseline comparability · not read · AI_NATIVE_READOUT_NOT_ENABLED/));
    expect(screen.queryByRole("dialog", { name: "Compare with baseline" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(document.querySelector("[data-compare-refusal]")?.textContent).toMatch(/^not read · AI_NATIVE_READOUT_NOT_ENABLED/);
  });
});
