/**
 * S7-A2 · screen 05 readout, review, Save lesson, decision draft, retract:
 * the B1 memory samples served as the server would (readout pending /
 * available / batch-recover, review receipt and attempts, the value-check
 * refusal, decision and profile samples), from server facts only — never a
 * fixture switcher. Polling runs on fake timers; every string is UTC / mono,
 * no locale formatting.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { MEMORY_COPY } from "../api/aiNativeRefusal";
import type { AiNativeAssessment, AiNativeDecision, AiNativeEvent, AiNativeReadout } from "../api/types";
import { NEXT_LINE, RETRY_REVIEW_REASON } from "../screens/ReadResults";
import { RETRACT_LABEL } from "../screens/ProfileRecords";
import {
  countsText,
  diagnosisText,
  exposureUnitText,
  limitsText,
  memoryFlags,
  NO_EFFECTS,
  PENDING_RUN_EVIDENCE,
  REQUEST_REVIEW,
  RETRY_REVIEW,
  REVIEW_STALE_LINE,
} from "../state/readout";
import { VERIFY_TIMING } from "../state/verify";
import {
  assessment, // S12-P10
  json,
  listPage,
  readFixture,
  RUN_A,
  s7Attempt,
  s7ErrorSample,
  s7Fixture,
  s7Profile,
  s7Readout,
  s7Sample,
  affordance, // S10-A1
  S7_ACTOR,
  S7_ALPHA, // S10-A1
  S7_ASSESSMENT, // S12-P10
  S7_REGISTERED,
  S7_RETRACTABLE_OBS,
  session,
  SID,
  type ReadFixture,
} from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
type Override = (url: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;

interface S7Server {
  fixture: ReadFixture & { readout: AiNativeReadout };
  readout: AiNativeReadout;
  extra?: Override;
}
let server: S7Server;

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

function serve(fixture: ReadFixture & { readout?: AiNativeReadout }, extra?: Override) {
  calls = [];
  server = { fixture: fixture as S7Server["fixture"], readout: fixture.readout as AiNativeReadout, extra };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      const answer = server.extra?.(url, method, body);
      if (answer) return answer;
      const f = server.fixture;
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(f.currentSource.status, f.currentSource.body);
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(f.hub.status, f.hub.body);
      if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(f.requestedSpec.status, f.requestedSpec.body);
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, { items: [], page: { has_more: false } });
      if (url.includes("/readout")) return json(200, server.readout, { ETag: server.readout.etag });
      if (url.includes("/exposures")) return json(200, f.exposures);
      if (url.includes("/profiles/")) return json(200, f.profile);
      if (url.includes("/snapshot")) return json(200, f.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(f.activity));
      return json(200, listPage([session()]));
    }),
  );
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          {/* 04 is not under test here: the prepare hand-off lands on a marker. */}
          <Route path="/research/quantbt/ai-native/verify/:sessionId" element={<div data-testid="verify-screen">04</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const READ = `/research/quantbt/ai-native/read-results/${SID}`;

async function open(fixture: ReadFixture & { readout?: AiNativeReadout }, extra?: Override) {
  serve(fixture, extra);
  const utils = renderAt(READ);
  await waitFor(() => expect(document.querySelector("[data-memory-readout]")).not.toBeNull());
  return utils;
}

function card(): HTMLElement {
  return document.querySelector("[data-memory-readout]") as HTMLElement;
}

function readoutRow(key: string): HTMLElement {
  const element = card().querySelector(`[data-readout-row="${key}"] .v`);
  if (!element) throw new Error(`no readout row ${key}`);
  return element as HTMLElement;
}

function posts(fragment: string): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.includes(fragment));
}

function gets(fragment: string): Call[] {
  return calls.filter((call) => call.method === "GET" && call.url.includes(fragment));
}

/** Every text the live region held, in order (MutationObserver on the one region). */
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

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  VERIFY_TIMING.pollFirstMs = 2000;
  VERIFY_TIMING.pollMaxMs = 10000;
});

/* ------------------------------------------------------------ pure parts */

describe("05 readout selectors", () => {
  it("words counts in the S6 format, unresolved / failed only when not zero, never a 0 for null", () => {
    const pending = s7Readout("pending");
    const recover = s7Readout("recover");
    if ("absence" in pending.ran || "absence" in recover.ran || !pending.ran.counts || !recover.ran.counts) throw new Error("batch samples expected");
    expect(countsText(recover.ran.counts)).toBe("planned 6 · reused 2 · admitted 3 · not started 0 · skipped 1");
    expect(countsText(pending.ran.counts)).toBe("planned 6 · reused 2 · admitted 3 · not started 0 · skipped 0 · failed 1");
  });

  it("reads limits, diagnosis and exposure units from codes, holdout NOT_TRACKED, the fixed probe as `1 trial · 1 window · no OOS claim`", () => {
    expect(limitsText(s7Readout("probe"))).toBe("1 trial · 1 window · no OOS claim · evidence pending");
    expect(limitsText(s7Readout("recover"))).toContain("fixed windows · no fold or OOS claim");
    expect(diagnosisText(s7Readout("recover").diagnosis)).toBe(
      "execution NOT_EVALUATED · evidence NOT_EVALUATED · comparability ISSUE · reuse OK · sample 3 windows · cost uncontrolled · exposure NOT_EVALUATED",
    );
    expect(diagnosisText(s7Readout("available").diagnosis)).toContain("cost not varied");
    expect(exposureUnitText({ run_id: RUN_A, lane: "HISTORICAL", rows: 2, policy: "EXPOSED", holdout: "NOT_TRACKED", inherited_from: null }, "FIXTURE")).toBe(
      `${RUN_A} · FIXTURE · historical · 2 rows · EXPOSED · holdout · NOT_TRACKED · per evaluation unit`,
    );
  });

  it("knows the flags only from the snapshot rows: no reviews.request row = the S2 screen", () => {
    expect(memoryFlags(readFixture("available").snapshot.available_actions)).toEqual({ readout: false, reviews: false });
    expect(memoryFlags(s7Fixture("available").snapshot.available_actions)).toEqual({ readout: true, reviews: true });
    expect(memoryFlags(s7Fixture("available", { review: "AI_NATIVE_REASON_FLAG_OFF" }).snapshot.available_actions)).toEqual({ readout: true, reviews: false });
  });
});

/* ------------------------------------------------------------- the card */

describe("05 readout card from the server's readout", () => {
  it("pending (agent view): Experiment readout · outcome summary · not a review, sourced PENDING_RUN_EVIDENCE, review pending, never supports (05-A03)", async () => {
    await open(s7Fixture("pending"));
    const head = card().querySelector(".ah") as HTMLElement;
    expect(head.textContent).toContain("Experiment readout");
    expect(head.textContent).toContain("xpt_i2y4daxjdm6jvxbaik3o · outcome summary · not a review");
    expect(head.textContent).toContain("proposed");
    expect(head.textContent).toContain("WAITING_EVIDENCE");
    expect(head.textContent).toContain("review pending");
    expect(readoutRow("sourced").textContent).toBe(PENDING_RUN_EVIDENCE);
    expect(readoutRow("question").textContent).toBe("Does RSI 9 beat RSI 14 out of sample on three windows?");
    expect(card().textContent).not.toMatch(/\bsupports\b|verified|PnL|Sharpe/i);
    expect(card().querySelector('[data-readout-row="keep"] .v')?.textContent).toBe("NOT_EVALUATED · no ready review");
    expect((screen.getByRole("button", { name: REQUEST_REVIEW }) as HTMLButtonElement).disabled).toBe(true);
    expect(card().textContent).toContain(`${REQUEST_REVIEW} · evidence pending · no scoped run has published evidence yet`);
  });

  it("three samples render every row or its typed absence, never 0 / - / N/A for a null (05-A02)", async () => {
    for (const view of ["pending", "available", "recover"] as const) {
      await open(s7Fixture(view));
      const rows = [...card().querySelectorAll("[data-readout-row] .v")].map((element) => element.textContent ?? "");
      for (const key of ["question", "scope", "counts", "runs", "sourced", "diagnosis", "keep", "limits", "rivals", "next", "assessment", "exposure", "review", "receipt"]) {
        expect(card().querySelector(`[data-readout-row="${key}"]`), `${view} ${key}`).not.toBeNull();
      }
      for (const text of rows) expect(text.trim()).not.toMatch(/^(0|-|N\/A)$/);
      expect(readoutRow("exposure").textContent).toContain("holdout · NOT_TRACKED");
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("lists a reused run once with its nodes, the skipped node without a run (05-A04, A17)", async () => {
    await open(s7Fixture("recover"));
    const runs = readoutRow("runs").textContent ?? "";
    for (const id of s7Readout("recover").scope.run_ids) expect(runs.split(id).length - 1).toBe(1);
    expect(runs).toContain("rrun_22222222222222222222222222222222 · FIXTURE · REUSE · a.w2");
    expect(readoutRow("failed").textContent).toBe("b · w1 · SKIPPED · no run · no evidence");
    expect(readoutRow("counts").textContent).toBe("planned 6 · reused 2 · admitted 3 · not started 0 · skipped 1");
  });

  it("a READY review that named nothing reads as that, never as no ready review", async () => {
    const fixture = s7Fixture("available");
    const review = fixture.readout!.review;
    await open({ ...fixture, readout: { ...fixture.readout!, review: { ...review, output: { ...review.output!, keep: [], next_test: null } } } });
    expect(card().querySelector('[data-readout-row="keep"] .v')?.textContent).toBe("NOT_RECORDED · the review kept nothing");
    expect(card().querySelector('[data-readout-row="next"] .v')?.textContent).toBe("NOT_RECORDED · the review named no next test");
  });

  it("says no fold or OOS result from fixed windows outside the user's own question (05-A01)", async () => {
    await open(s7Fixture("available"));
    const question = readoutRow("question").textContent ?? "";
    const rest = (card().textContent ?? "").replace(question, "").replace(/no fold or OOS claim|no OOS claim/g, "");
    expect(rest).not.toMatch(/OOS|out of sample|\bfolds?\b/i);
    expect(readoutRow("limits").textContent).toContain("fixed windows · no fold or OOS claim");
  });

  it("available: READY rows verbatim, review prose marked agent text · not machine-checked, rivals and assessment from the profile", async () => {
    await open(s7Fixture("available"));
    expect(readoutRow("keep").textContent).toBe("b.w2 beats a.w2 on the matched window · agent text · not machine-checked");
    expect(readoutRow("next").textContent).toContain("Does RSI 9 hold on w3 with matched fees? · The only other window is confounded.");
    expect(readoutRow("rivals").textContent).toBe("entry filter not varied");
    expect(readoutRow("assessment").textContent).toBe("INCONCLUSIVE · review PROPOSED");
    expect(readoutRow("sourced").textContent).toContain("NET_RETURN_FRACTION · PRESENT · 0.042 FRACTION · rrun_55555555555555555555555555555555@p13r1_");
    expect(readoutRow("receipt").textContent).toBe("readout · complete · REAL");
    expect(card().querySelectorAll("[data-prose]").length).toBeGreaterThanOrEqual(3);
    /* S7-A-F1 (a): the contract word UNVERIFIED verbatim beside each prose label. */
    const flags = [...card().querySelectorAll("[data-prose-unverified]")].map((node) => node.textContent?.trim());
    expect(flags.length).toBeGreaterThanOrEqual(3);
    expect(flags.every((text) => text === "UNVERIFIED")).toBe(true);
  });

  // S7-A-F1 (b)
  it("two synchronous clicks on Request review send one POST (in-flight ref, not React state)", async () => {
    const receipt = s7Sample<{ review_id: string }>("review-attempt-receipt", "aiNativeReviewRequestV1");
    let release: (() => void) | null = null;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await open(s7Fixture("not-requested"), (url, method) =>
      url.endsWith("/reviews") && method === "POST" ? (held.then(() => json(202, receipt)) as unknown as Response) : undefined,
    );
    const button = within(card()).getByRole("button", { name: REQUEST_REVIEW });
    act(() => {
      button.click();
      button.click();
    });
    await waitFor(() => expect(posts("/reviews")).toHaveLength(1));
    await act(async () => {
      release?.();
      await held;
    });
    expect(posts("/reviews")).toHaveLength(1);
  });

  // S7-A-F1 B1
  it("readout values wrap at every width: the S7 rule overrides the base nowrap / ellipsis", () => {
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    expect(css).toMatch(/\[data-memory-readout\] \.an-kv \.v,\s*\[data-memory-readout\] \.an-kv \.v\.absent \{\s*white-space: normal;\s*overflow: visible;\s*overflow-wrap: anywhere;\s*word-break: break-word;\s*text-overflow: clip;/);
    // PV11 round 2 (lead): the profile records under the 05 readout share the 06 wrap rule.
    expect(css).toMatch(/\[data-screen="05 Read Results"\] \[data-profile\] \.an-kv \.v,\s*\[data-screen="05 Read Results"\] \[data-profile\] \.an-kv \.v\.absent \{\s*white-space: normal;/);
  });
  // end S7-A-F1

  it("probe and no-experiment scopes read their typed absences (NOT_RECORDED, SINGLE_NODE_NO_COMPARATOR, NO_EXPERIMENT)", async () => {
    await open(s7Fixture("probe"));
    expect(card().querySelector(".ah")?.textContent).toContain("Probe readout · historical lane");
    expect(readoutRow("question").textContent).toBe("NOT_RECORDED");
    expect(readoutRow("pair").textContent).toBe("SINGLE_NODE_NO_COMPARATOR");
    expect(readoutRow("limits").textContent).toBe("1 trial · 1 window · no OOS claim · evidence pending");
    cleanup();
    vi.unstubAllGlobals();
    await open(s7Fixture("no-experiment"));
    expect(readoutRow("ran").textContent).toBe(`NO_EXPERIMENT · pinned run ${RUN_A}`);
    expect(readoutRow("pair").textContent).toBe("NO_EXPERIMENT");
  });

  it("STALE: the old output stays, the review row says why, Retry review reads the new revision", async () => {
    await open(s7Fixture("stale"));
    expect(readoutRow("review").textContent).toContain(REVIEW_STALE_LINE);
    expect(card().querySelector("[data-review-chip]")?.textContent).toBe("review stale");
    expect((screen.getByRole("button", { name: RETRY_REVIEW }) as HTMLButtonElement).disabled).toBe(false);
  });
});

/* ------------------------------------------------------------ the review */

describe("05 review attempts", () => {
  it("Request → GENERATING → READY: one POST per click, polled on fake timers, the loop stops, zero runs made by the screen (05-A10, UXB-T058)", async () => {
    const receipt = s7Sample<{ review_id: string }>("review-attempt-receipt", "aiNativeReviewRequestV1");
    const answers = [s7Attempt("GENERATING", receipt.review_id), s7Attempt("READY", receipt.review_id)];
    const generating = { ...s7Readout("available"), review: { ...s7Readout("available").review, state: "GENERATING" as const, review_id: receipt.review_id, ordinal: 1, output: null } };
    await open(s7Fixture("not-requested"), (url, method) => {
      if (url.endsWith("/reviews") && method === "POST") {
        server.readout = generating;
        return json(202, receipt);
      }
      if (url.includes(`/reviews/${receipt.review_id}`)) {
        const next = answers.length > 1 ? answers.shift() : answers[0];
        if (next?.state === "READY") server.readout = { ...s7Readout("available"), review: { ...s7Readout("available").review, review_id: receipt.review_id } };
        return json(200, next, { ETag: `"rvw-${next?.state}"` });
      }
      return undefined;
    });
    const live = recordLive();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const button = screen.getByRole("button", { name: REQUEST_REVIEW });
    fireEvent.click(button);
    fireEvent.click(button);
    await flush();
    await flush();
    expect(posts("/reviews")).toHaveLength(1);
    expect(posts("/reviews")[0].body).toMatchObject({ session_id: SID, scope: { experiment_id: "xpt_i2y4daxjdm6jvxbaik3o" } });
    expect(typeof posts("/reviews")[0].body?.idempotency_key).toBe("string");
    /* Locked while the attempt generates: the label moves to Retry review, disabled with its reason. */
    expect((screen.getByRole("button", { name: RETRY_REVIEW }) as HTMLButtonElement).disabled).toBe(true);
    await flush(VERIFY_TIMING.pollFirstMs);
    expect(gets(`/reviews/${receipt.review_id}`)).toHaveLength(1);
    await flush(2 * VERIFY_TIMING.pollFirstMs);
    expect(gets(`/reviews/${receipt.review_id}`)).toHaveLength(2);
    await flush(60_000);
    expect(gets(`/reviews/${receipt.review_id}`)).toHaveLength(2);
    vi.useRealTimers();
    await waitFor(() => expect(card().getAttribute("data-review-state")).toBe("READY"));
    live.stop();
    const said = live.texts.join(" | ");
    expect(said.split(`review requested · ${receipt.review_id}`).length - 1).toBe(1);
    expect(said).toContain("QuantBT runs created 0");
    expect(said.split(`${receipt.review_id} · READY`).length - 1).toBe(1);
    expect(calls.filter((call) => call.method === "POST" && /experiments|plans|approv|dispatch|commands|\/runs/.test(call.url))).toHaveLength(0);
  });

  it("FAILED_PROVIDER keeps the readout and the chat usable, composes the recover facts, Retry review is one new attempt (05-A05, A20)", async () => {
    let release: (value: Response) => void = () => undefined;
    await open(s7Fixture("recover"), (url, method) => {
      if (url.endsWith("/reviews") && method === "POST") return new Promise<Response>((resolve) => (release = resolve)) as unknown as Response;
      return undefined;
    });
    expect(card().getAttribute("data-review-state")).toBe("FAILED_PROVIDER");
    expect(card().querySelector("[data-review-chip]")?.textContent).toBe("provider unavailable");
    const recover = document.querySelector("[data-recover-text]")?.textContent ?? "";
    expect(recover).toContain("planned 6 · reused 2 · admitted 3 · not started 0 · skipped 1");
    expect(recover).toContain("b · w1 SKIPPED");
    expect(recover).toContain("nothing was rerun");
    expect(screen.getByText("Reload restored this from receipts and events, not from the chat history.")).toBeTruthy();
    expect(readoutRow("counts")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).disabled).toBe(false);
    const retry = screen.getByRole("button", { name: RETRY_REVIEW });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(posts("/reviews")).toHaveLength(1));
    expect((retry as HTMLButtonElement).disabled).toBe(true);
    await act(async () => release(json(202, s7Sample("review-attempt-receipt", "aiNativeReviewRequestV1"))));
    expect(posts("/reviews")).toHaveLength(1);
    expect(calls.filter((call) => call.method === "POST" && /experiments|approv|dispatch|commands/.test(call.url))).toHaveLength(0);
  });

  it("409 REVIEW_EVIDENCE_NOT_READY shows the per-run readiness verbatim; 409 REVIEW_BUDGET_EXHAUSTED its facts, nothing else offered", async () => {
    const reads = [{ run_id: RUN_A, revision: null, readiness: "NOT_READY", availability_state: "PENDING_SOURCE_CALLBACK" }];
    let answer = json(409, { error: { code: "REVIEW_EVIDENCE_NOT_READY", message: "x" }, request_id: "req-1", details: { evidence_read: reads } });
    await open(s7Fixture("not-requested"), (url, method) => (url.endsWith("/reviews") && method === "POST" ? answer : undefined));
    fireEvent.click(screen.getByRole("button", { name: REQUEST_REVIEW }));
    await waitFor(() => expect(document.querySelector("[data-review-refusal]")).not.toBeNull());
    const refusal = document.querySelector("[data-review-refusal]") as HTMLElement;
    expect(refusal.textContent).toContain(MEMORY_COPY.evidenceNotReady);
    expect(refusal.textContent).toContain(`${RUN_A} · NOT_READY · availability PENDING_SOURCE_CALLBACK · revision not published`);
    answer = json(409, { error: { code: "REVIEW_BUDGET_EXHAUSTED", message: "x" }, request_id: "req-2", details: { budget: { used: 3, limit: 3 } } });
    fireEvent.click(screen.getByRole("button", { name: REQUEST_REVIEW }));
    await waitFor(() => expect(document.querySelector("[data-review-refusal]")?.textContent).toContain(MEMORY_COPY.reviewBudget));
    expect(document.querySelector("[data-review-refusal]")?.textContent).toContain("attempts used 3 of 3");
    expect(posts("/reviews")).toHaveLength(2);
    expect(new Set(posts("/reviews").map((call) => call.body?.idempotency_key)).size).toBe(2);
  });

  it("reviews flag off (readout on): the DX-86 disabled copy byte for byte", async () => {
    await open(s7Fixture("recover", { review: "AI_NATIVE_REASON_FLAG_OFF" }));
    expect((screen.getByRole("button", { name: RETRY_REVIEW }) as HTMLButtonElement).disabled).toBe(true);
    expect(card().textContent).toContain(`Retry review · ${RETRY_REVIEW_REASON}`);
  });
});

/* ------------------------------------------------- Save lesson, decision */

describe("05 Save lesson and decision draft", () => {
  it("sends the role with the cited value; a server value-check refusal shows what was not saved and the revisions", async () => {
    const mismatch = s7ErrorSample("finding-value-mismatch");
    await open(s7Fixture("available"), (url, method) => (url.endsWith("/observations") && method === "POST" ? json(mismatch.status, mismatch.body) : undefined));
    await waitFor(() => expect(document.querySelector('[data-result-row="sharpe"]')).not.toBeNull());
    fireEvent.click(within(card()).getByRole("button", { name: "Save lesson" }));
    const form = screen.getByRole("form", { name: "Save lesson" });
    fireEvent.change(within(form).getByLabelText("lesson"), { target: { value: "net return held on b.w2" } });
    fireEvent.change(within(form).getByLabelText("role"), { target: { value: "STRENGTH" } });
    fireEvent.change(within(form).getByLabelText("value"), { target: { value: "sharpe" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record observation" }));
    await waitFor(() => expect(document.querySelector("[data-lesson-refusal]")).not.toBeNull());
    expect(posts("/observations")).toHaveLength(1);
    expect(posts("/observations")[0].body).toMatchObject({ role: "STRENGTH", value: { state: "PRESENT" } });
    const refusal = document.querySelector("[data-lesson-refusal]")?.textContent ?? "";
    expect(refusal).toContain(MEMORY_COPY.findingValueMismatch);
    expect(refusal).toContain("check VALUE_MATCH · metric NET_RETURN_FRACTION · cited revision p13r1_");
    expect(refusal).toContain("read the lane again");
  });

  it("never sends an unsourced number: a cell that was not read is blocked client-side (DX-83)", async () => {
    const fixture = s7Fixture("available");
    await open({ ...fixture, hub: { status: 503, body: { error: { code: "RESEARCH_UNAVAILABLE", message: "down" } } } });
    await waitFor(() => expect(document.querySelector('[data-result-row="sharpe"]')).not.toBeNull());
    fireEvent.click(within(card()).getByRole("button", { name: "Save lesson" }));
    const form = screen.getByRole("form", { name: "Save lesson" });
    fireEvent.change(within(form).getByLabelText("lesson"), { target: { value: "a number" } });
    fireEvent.change(within(form).getByLabelText("value"), { target: { value: "sharpe" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record observation" }));
    await waitFor(() => expect(document.querySelector("[data-lesson-blocked]")?.textContent).toBe("unsourced number blocked"));
    expect(posts("/observations")).toHaveLength(0);
  });

  it("records a decision draft PROPOSED; the card offers Review decision (06), never an accept call (05-A15, S05:23)", async () => {
    const proposed = s7Sample<AiNativeDecision>("decision-proposed-pending", "aiNativeDecisionCreateV1");
    await open(s7Fixture("available"), (url, method) => {
      if (url.endsWith("/decisions") && method === "POST") {
        server.fixture = { ...server.fixture, profile: s7Profile({ decisions: [proposed] }) };
        return json(201, proposed);
      }
      return undefined;
    });
    fireEvent.click(within(card()).getByRole("button", { name: "Save lesson" }));
    const form = screen.getByRole("form", { name: "Save lesson" });
    fireEvent.click(within(form).getByLabelText(/record as decision draft/));
    fireEvent.click(within(form).getByRole("button", { name: "Record decision draft" }));
    expect(document.querySelector("[data-lesson-blocked]")?.textContent).toBe("write the rationale first · a decision draft needs one");
    expect(posts("/decisions")).toHaveLength(0);
    fireEvent.change(within(form).getByLabelText("kind"), { target: { value: "ACCEPT_FOR_NEXT_TEST" } });
    fireEvent.change(within(form).getByLabelText("rationale"), { target: { value: "Test RSI 9 on w3 with matched fees." } });
    fireEvent.click(within(form).getByRole("button", { name: "Record decision draft" }));
    await waitFor(() => expect(posts("/decisions")).toHaveLength(1));
    expect(posts("/decisions")[0].body).toMatchObject({ alpha_id: "a-memory", decision: "ACCEPT_FOR_NEXT_TEST", assessment_ids: ["asm_addwnfvuqp75335y6aql"] });
    expect((posts("/decisions")[0].body?.refs as unknown[]).length).toBeGreaterThan(0);
    await waitFor(() => expect(document.querySelector(`[data-record="${proposed.record_id}"]`)).not.toBeNull());
    const decisionCard = document.querySelector(`[data-record="${proposed.record_id}"]`) as HTMLElement;
    expect(decisionCard.textContent).toContain(NO_EFFECTS);
    expect(decisionCard.textContent).toContain("dcn_ubokbzfukvlbd7dsl5ql on accept");
    expect(document.querySelector("[data-lesson-saved]")?.textContent).toContain(`decision draft recorded · ${proposed.record_id} · ACCEPT_FOR_NEXT_TEST · PROPOSED`);
    fireEvent.click(within(decisionCard).getByRole("button", { name: "Review decision" }));
    // S7-A1: Review decision now opens 06 Next version with the decision in router state.
    await waitFor(() => expect(document.querySelector('[data-screen="06 Next Version"]')).not.toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(calls.filter((call) => call.url.includes("/accept") || call.url.includes("/reject"))).toHaveLength(0);
  });

  // S12-P7 (DX-333): the accept / reject target is the snapshot's decisions.accept row (newest PROPOSED of the alpha); a cached snapshot kept 06 at "no open decision proposal".
  it("re-reads the session snapshot after a decision draft, so 06 reads the server's accept / reject target", async () => {
    const proposed = s7Sample<AiNativeDecision>("decision-proposed-pending", "aiNativeDecisionCreateV1");
    await open(s7Fixture("available"), (url, method) => {
      if (url.endsWith("/decisions") && method === "POST") {
        server.fixture = { ...server.fixture, profile: s7Profile({ decisions: [proposed] }) };
        return json(201, proposed);
      }
      return undefined;
    });
    fireEvent.click(within(card()).getByRole("button", { name: "Save lesson" }));
    const form = screen.getByRole("form", { name: "Save lesson" });
    fireEvent.click(within(form).getByLabelText(/record as decision draft/));
    fireEvent.change(within(form).getByLabelText("rationale"), { target: { value: "Continue with a child version." } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const before = gets("/snapshot").length;
    fireEvent.click(within(form).getByRole("button", { name: "Record decision draft" }));
    await waitFor(() => expect(posts("/decisions")).toHaveLength(1));
    await waitFor(() => expect(gets("/snapshot").length).toBeGreaterThan(before));
  });

  it("shows a REJECTED decision with its reason and no Review decision", async () => {
    const rejected = s7Sample<AiNativeDecision>("decision-rejected", "aiNativeDecisionRejectV1");
    await open(s7Fixture("available", { profile: s7Profile({ decisions: [rejected] }) }));
    await waitFor(() => expect(document.querySelector(`[data-record="${rejected.record_id}"]`)).not.toBeNull());
    const decisionCard = document.querySelector(`[data-record="${rejected.record_id}"]`) as HTMLElement;
    expect(decisionCard.textContent).toContain("REJECTED");
    expect(decisionCard.textContent).toContain("Edit the proposal instead.");
    expect(within(decisionCard).queryByRole("button", { name: "Review decision" })).toBeNull();
  });
});

/* ------------------------------------------- S12-P10 · person-authored assessment (A2 §9.8, QF-BE-11, QE-J08) */

const S12_ASM = "asm_pqassessmentrecorda2";
const S12_RETRACTED_OBS = "obs_327mtf72infe6m5qxxwm";

/** The record the server stores for the person's assessment (USER, RECORDED). */
function personAssessment(patch: Partial<AiNativeAssessment> = {}): AiNativeAssessment {
  return assessment({
    record_id: S12_ASM,
    alpha_id: S7_ALPHA,
    hypothesis: "The edge survives out of sample.",
    rivals: ["The in-sample fit is noise.", "Fees were understated."],
    observation_ids: [S7_RETRACTABLE_OBS],
    evidence_status: "INCONCLUSIVE",
    review_status: "RECORDED",
    reasoning_summary: "One readable run is not support either way.",
    author: { actor_user_id: S7_ACTOR, source: "USER" },
    ...patch,
  });
}

function openAssessment(): HTMLElement {
  fireEvent.click(within(card()).getByRole("button", { name: "Save lesson" }));
  const form = screen.getByRole("form", { name: "Save lesson" });
  fireEvent.click(within(form).getByRole("radio", { name: /^assessment/ }));
  return form;
}

function recordButton(form: HTMLElement): HTMLButtonElement {
  return within(form).getByRole("button", { name: "Record assessment" }) as HTMLButtonElement;
}

function describedBy(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

describe("S12-P10 · 05 Save lesson › assessment (A2 §9.8)", () => {
  it("records the person's assessment: one POST /assessments with the typed body, the saved line, and the re-read profile lists it as its own record", async () => {
    const saved = personAssessment();
    await open(s7Fixture("available"), (url, method) => {
      if (url.endsWith("/assessments") && method === "POST") {
        server.fixture = { ...server.fixture, profile: s7Profile({ assessments: [saved] }) };
        return json(201, saved);
      }
      return undefined;
    });
    await waitFor(() => expect(document.querySelector(`[data-record="${S7_ASSESSMENT}"]`)).not.toBeNull());
    const form = openAssessment();
    /* Nothing is defaulted: the status starts unchosen and the record waits for the typed fields. */
    expect((within(form).getByRole("combobox", { name: "evidence status" }) as HTMLSelectElement).value).toBe("");
    expect(recordButton(form).disabled).toBe(true);
    expect(within(form).queryByRole("button", { name: "Record observation" })).toBeNull();
    /* Each observation of this alpha is a checkbox named by its id, its assertion as the description; a retracted one says so. */
    const cited = within(form).getByRole("checkbox", { name: S7_RETRACTABLE_OBS }) as HTMLInputElement;
    expect(cited.checked).toBe(false);
    expect(describedBy(cited)).toContain("Net return of a.w1 is 3.1 %.");
    expect(describedBy(within(form).getByRole("checkbox", { name: S12_RETRACTED_OBS }))).toContain("retracted");
    fireEvent.change(within(form).getByRole("textbox", { name: "hypothesis" }), { target: { value: "  The edge survives out of sample. " } });
    fireEvent.change(within(form).getByRole("textbox", { name: "rivals" }), { target: { value: "The in-sample fit is noise.\n\n  Fees were understated.  \n" } });
    fireEvent.click(cited);
    fireEvent.change(within(form).getByRole("combobox", { name: "evidence status" }), { target: { value: "INCONCLUSIVE" } });
    expect(recordButton(form).disabled).toBe(true);
    fireEvent.change(within(form).getByRole("textbox", { name: "reasoning" }), { target: { value: "One readable run is not support either way." } });
    expect(recordButton(form).disabled).toBe(false);
    fireEvent.click(recordButton(form));
    await waitFor(() => expect(posts("/assessments")).toHaveLength(1));
    const body = posts("/assessments")[0].body as Record<string, unknown>;
    expect(body).toMatchObject({
      alpha_id: S7_ALPHA,
      hypothesis: "The edge survives out of sample.",
      rivals: ["The in-sample fit is noise.", "Fees were understated."],
      observation_ids: [S7_RETRACTABLE_OBS],
      evidence_status: "INCONCLUSIVE",
      reasoning_summary: "One readable run is not support either way.",
      scope: { lane: "HISTORICAL", window: null, fold: null },
    });
    expect((body.refs as unknown[]).length).toBeGreaterThan(0);
    expect(typeof body.idempotency_key).toBe("string");
    expect(posts("/observations")).toHaveLength(0);
    expect(posts("/decisions")).toHaveLength(0);
    await waitFor(() => expect(document.querySelector("[data-lesson-saved]")?.textContent).toContain(`assessment recorded · ${S12_ASM} · INCONCLUSIVE`));
    await waitFor(() => expect(document.querySelector(`[data-record="${S12_ASM}"]`)).not.toBeNull());
    expect(document.querySelector(`[data-record="${S12_ASM}"]`)?.getAttribute("data-record-kind")).toBe("ASSESSMENT");
    /* Its own record, beside the agent's assessment and the observation it cites. */
    expect(document.querySelector(`[data-record="${S7_ASSESSMENT}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-record="${S7_RETRACTABLE_OBS}"]`)?.getAttribute("data-record-kind")).toBe("OBSERVATION");
  });

  it("SUPPORTED without a checked observation is sent as typed; pending while in flight, then the server's refusal verbatim (code + message), nothing recorded", async () => {
    let answer: (response: Response) => void = () => undefined;
    const held = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    await open(s7Fixture("available"), (url, method) =>
      url.endsWith("/assessments") && method === "POST" ? (held as unknown as Response) : undefined,
    );
    const form = openAssessment();
    expect(within(form).getByText(/SUPPORTED_IN_SCOPE · CONTRADICTED_IN_SCOPE need at least one cited observation with a present value/)).toBeTruthy();
    const options = Array.from((within(form).getByRole("combobox", { name: "evidence status" }) as HTMLSelectElement).options).map((option) => option.value);
    expect(options).toEqual(["", "PENDING", "INCONCLUSIVE", "SUPPORTED_IN_SCOPE", "CONTRADICTED_IN_SCOPE"]);
    fireEvent.change(within(form).getByRole("textbox", { name: "hypothesis" }), { target: { value: "RSI 9 beats RSI 14." } });
    fireEvent.change(within(form).getByRole("combobox", { name: "evidence status" }), { target: { value: "SUPPORTED_IN_SCOPE" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "reasoning" }), { target: { value: "It looked better." } });
    fireEvent.click(recordButton(form));
    await waitFor(() => expect(posts("/assessments")).toHaveLength(1));
    expect(posts("/assessments")[0].body).toMatchObject({ evidence_status: "SUPPORTED_IN_SCOPE", observation_ids: [], rivals: [] });
    expect(recordButton(form).disabled).toBe(true);
    expect(recordButton(form).getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      answer(json(422, { error: { code: "ASSESSMENT_EVIDENCE_INSUFFICIENT", message: "Supported or contradicted needs at least one observation with a present value." }, request_id: "req_p10" }));
      await held;
    });
    await waitFor(() => expect(document.querySelector("[data-lesson-refusal]")).not.toBeNull());
    const refusal = document.querySelector("[data-lesson-refusal]")?.textContent ?? "";
    expect(refusal).toContain("not saved · ASSESSMENT_EVIDENCE_INSUFFICIENT · Supported or contradicted needs at least one observation with a present value.");
    expect(recordButton(form).disabled).toBe(false);
    expect(document.querySelector("[data-lesson-saved]")).toBeNull();
    expect((within(form).getByRole("textbox", { name: "hypothesis" }) as HTMLTextAreaElement).value).toBe("RSI 9 beats RSI 14.");
  });

  it("is gated by the snapshot's assessments.create row: absent → not offered, disabled → its reason; never enabled locally", async () => {
    await open(s7Fixture("available", { assessment: null }));
    fireEvent.click(within(card()).getByRole("button", { name: "Save lesson" }));
    let form = screen.getByRole("form", { name: "Save lesson" });
    let radio = within(form).getByRole("radio", { name: /^assessment/ }) as HTMLInputElement;
    expect(radio.disabled).toBe(true);
    expect(describedBy(radio)).toContain("assessments.create is not offered in this session");
    expect(within(form).queryByRole("button", { name: "Record assessment" })).toBeNull();
    cleanup();
    await open(s7Fixture("available", { assessment: "AI_NATIVE_REASON_TASK_BUSY" }));
    fireEvent.click(within(card()).getByRole("button", { name: "Save lesson" }));
    form = screen.getByRole("form", { name: "Save lesson" });
    radio = within(form).getByRole("radio", { name: /^assessment/ }) as HTMLInputElement;
    expect(radio.disabled).toBe(true);
    expect(describedBy(radio)).toContain("record as assessment ·");
    expect(describedBy(radio)).not.toContain("not offered");
  });
});

/* -------------------------------------------------------------- retract */

describe("05 retract", () => {
  it("retracts the actor's own record through a modal reason dialog; the tombstone follows the receipt and is said once", async () => {
    const base = s7Profile();
    await open(s7Fixture("available"), (url, method) => {
      if (url.includes(`/profile-records/${S7_RETRACTABLE_OBS}/retract`) && method === "POST") {
        server.fixture = {
          ...server.fixture,
          profile: {
            ...base,
            observations: base.observations.map((record) =>
              record.record_id === S7_RETRACTABLE_OBS ? { ...record, retracted: { retraction_id: "rtr_aaaaaaaaaaaaaaaaaaaa", actor_user_id: S7_ACTOR, reason: "cited the wrong window", at_utc_ms: 1791000000300 } } : record,
            ),
          },
        };
        return json(200, { schema_version: "ai_native.record_retraction.v1", retraction_id: "rtr_aaaaaaaaaaaaaaaaaaaa", record_id: S7_RETRACTABLE_OBS, actor_user_id: S7_ACTOR, reason: "cited the wrong window", at_utc_ms: 1791000000300 });
      }
      return undefined;
    });
    await waitFor(() => expect(document.querySelector(`[data-retract="${S7_RETRACTABLE_OBS}"]`)).not.toBeNull());
    /* The already-retracted LIMIT shows its tombstone and offers nothing. */
    expect(document.querySelector('[data-tombstone="obs_327mtf72infe6m5qxxwm"]')?.textContent).toContain("retracted · rtr_hhbwjkoz3ktmbw6qgihu · Wrong window cited.");
    const live = recordLive();
    const opener = document.querySelector(`[data-retract="${S7_RETRACTABLE_OBS}"]`) as HTMLElement;
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Retract record" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Keep record" }));
    fireEvent.click(within(dialog).getByRole("button", { name: RETRACT_LABEL }));
    expect(within(dialog).getByText("write why you retract it first")).toBeTruthy();
    expect(posts("/retract")).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText("reason"), { target: { value: "cited the wrong window" } });
    fireEvent.click(within(dialog).getByRole("button", { name: RETRACT_LABEL }));
    await waitFor(() => expect(document.querySelector(`[data-tombstone="${S7_RETRACTABLE_OBS}"]`)).not.toBeNull());
    expect(posts("/retract")).toHaveLength(1);
    expect(posts("/retract")[0].body).toMatchObject({ reason: "cited the wrong window" });
    expect(document.querySelector(`[data-record="${S7_RETRACTABLE_OBS}"]`)?.textContent).toContain("Net return of a.w1 is 3.1 %.");
    live.stop();
    expect(live.texts.filter((text) => text.includes("retracted · obs_i2dpnspo3xm4sbdw4hkp · rtr_aaaaaaaaaaaaaaaaaaaa"))).toHaveLength(1);
  });

  it("Esc closes the retract dialog and returns focus to Retract", async () => {
    await open(s7Fixture("available"));
    await waitFor(() => expect(document.querySelector(`[data-retract="${S7_RETRACTABLE_OBS}"]`)).not.toBeNull());
    const opener = document.querySelector(`[data-retract="${S7_RETRACTABLE_OBS}"]`) as HTMLElement;
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Retract record" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Retract record" })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

/* ------------------------------------------- Propose next experiment */

describe("05 Propose next experiment", () => {
  it("enabled with a registered version: one plan read, one POST experiments, then 04", async () => {
    const plan = { plan_revision_id: "pl_kldbjlzhijecy3rrvhc3", spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: "a-memory", alpha_version_id: S7_REGISTERED, digest: `sha256:${"ab".repeat(32)}` } } };
    await open(s7Fixture("available", { registered: S7_REGISTERED }), (url, method) => {
      if (url.includes("/plans/pl_kldbjlzhijecy3rrvhc3")) return json(200, plan);
      if (url.endsWith("/experiments") && method === "POST") return json(201, { schema_version: "ai_native.experiment_create.v1", experiment: { experiment_id: "xpt_nextaaaaaaaaaaaaaaaa" } });
      return undefined;
    });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Test this claim" }));
    await waitFor(() => expect(posts("/experiments")).toHaveLength(1));
    expect(posts("/experiments")[0].body).toMatchObject({ session_id: SID, question: "Does RSI 9 hold on w3 with matched fees?", spec: { source: plan.spec.source } });
    expect(gets("/plans/")).toHaveLength(1);
    /* The hand-off: 05 is left for 04 Verify, bound to the session. */
    await waitFor(() => expect(screen.getByTestId("verify-screen")).toBeTruthy());
  });

  it("S12-P19 D4: the snapshot lists the session-wide drafts.create row first; the row naming the registered version still opens both prepare rows", async () => {
    /* As session.service.ts assembles it: the authoring axis (target_ref null) comes before the memory axis. */
    const fixture = withSnapshot(s7Fixture("available", { registered: S7_REGISTERED }), (snap) => {
      const row = snap.available_actions.find((item) => item.action_id === "drafts.create")!;
      return { available_actions: [{ ...row, target_ref: null }, ...snap.available_actions] };
    });
    await open(fixture);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect((screen.getByRole("button", { name: "Test this claim" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Quick QuantBT probe" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("without a registered version the S05:112 reasons stand, verbatim", async () => {
    await open(s7Fixture("recover"));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect((screen.getByRole("button", { name: "Test this claim" }) as HTMLButtonElement).disabled).toBe(true);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Test this claim · claim tested");
    expect(text).toContain("Quick QuantBT probe · no open question");
    expect(text).toContain("Run this batch · batch finished · evidence pending");
  });
});

/* ------------------------------------------------------- flags and a11y */

describe("05 flags off and accessibility", () => {
  it("flags off: the S2 screen, no readout read, no live region of S7, DX-86 copy", async () => {
    serve(readFixture("recover"));
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-readout-card]")).not.toBeNull());
    expect(document.querySelector("[data-memory-readout]")).toBeNull();
    expect(document.querySelector("[data-live-region]")).toBeNull();
    expect(gets("/readout")).toHaveLength(0);
    expect(document.querySelector("[data-readout-card]")?.textContent).toContain(`Retry review · ${RETRY_REVIEW_REASON}`);
    expect(screen.getByText(NEXT_LINE).tagName).toBe("DIV");
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.querySelector('[data-activity-list][aria-live="polite"]')).not.toBeNull();
  });

  it("one always-mounted polite live region while the readout is on; the Activity list is not live", async () => {
    await open(s7Fixture("available"));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.querySelector("[data-activity-list]")?.hasAttribute("aria-live")).toBe(false);
    const regions = document.querySelectorAll('[aria-live="polite"]');
    expect(regions).toHaveLength(1);
    expect((regions[0] as HTMLElement).hasAttribute("data-live-region")).toBe(true);
  });

  it("uses no tab order, no scrolling focus, no raw colour, no forbidden product names in the S7 sources", () => {
    for (const file of ["../screens/ReadResults.tsx", "../screens/ProfileRecords.tsx", "../state/readout.ts"]) {
      const source = readFileSync(join(__dirname, file), "utf8");
      expect(source).not.toMatch(/tabIndex|tabindex|scrollIntoView|#[0-9a-fA-F]{3,8}\b|TradingView|Pine|QuantView|toFixed|toLocaleString|Intl\./);
    }
  });
});

// S10-A1
/* ------------------------------------------- S10-A1 · 05 closeout items */

const S10_PLAN = "pl_kldbjlzhijecy3rrvhc3";
const S10_XPT = "xpt_i2y4daxjdm6jvxbaik3o";
const S10_SOURCE = { kind: "REGISTERED_ALPHA_VERSION" as const, alpha_id: "a-memory", alpha_version_id: S7_REGISTERED, digest: `sha256:${"cd".repeat(32)}` };

function withSnapshot(fixture: ReturnType<typeof s7Fixture>, patch: (snap: ReturnType<typeof s7Fixture>["snapshot"]) => Partial<ReturnType<typeof s7Fixture>["snapshot"]>) {
  return { ...fixture, snapshot: { ...fixture.snapshot, ...patch(fixture.snapshot) } };
}

const planAxis = (registered: typeof S10_SOURCE | null | undefined) => ({
  experiment_id: S10_XPT,
  plan_revision_id: S10_PLAN,
  seq: 1,
  compilation_status: "READY_TO_APPROVE" as const,
  derived: "CURRENT" as const,
  ...(registered === undefined ? {} : { registered_source: registered }),
});

describe("S10-A1 · 05 Prepare reads the registered source from the plan axis (F10-03)", () => {
  it("with `axes.plan.registered_source` there is no plan read; the POST carries that source verbatim", async () => {
    const fixture = withSnapshot(s7Fixture("available", { registered: S7_REGISTERED }), (snap) => ({ axes: { ...snap.axes, plan: planAxis(S10_SOURCE) } }));
    await open(fixture, (url, method) =>
      url.endsWith("/experiments") && method === "POST" ? json(201, { schema_version: "ai_native.experiment_create.v1", experiment: { experiment_id: "xpt_nextaaaaaaaaaaaaaaaa" } }) : undefined,
    );
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Test this claim" }));
    await waitFor(() => expect(posts("/experiments")).toHaveLength(1));
    expect(gets("/plans/")).toHaveLength(0);
    expect(posts("/experiments")[0].body).toMatchObject({ spec: { source: S10_SOURCE } });
  });

  it("a published null (no registered source) refuses with the typed reason and posts nothing", async () => {
    const fixture = withSnapshot(s7Fixture("available", { registered: S7_REGISTERED }), (snap) => ({ axes: { ...snap.axes, plan: planAxis(null) } }));
    await open(fixture);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Test this claim" }));
    await waitFor(() => {
      if (!screen.queryByRole("button", { name: "Test this claim" })) fireEvent.click(screen.getByRole("button", { name: "Actions" }));
      expect(document.querySelector("[data-prepare-refusal]")).not.toBeNull();
    });
    expect(gets("/plans/")).toHaveLength(0);
    expect(posts("/experiments")).toHaveLength(0);
  });
});

describe("S10-A1 · 05 Run this batch (F10-02)", () => {
  it("S12-P19 D7: a batch waiting for its approval is not `batch finished`: the closed row says the server's reason", async () => {
    const dispatch = { ...affordance({ action_id: "experiments.dispatch_remaining", target_ref: S10_PLAN, effect_class: "RUN_CONTROL" }), enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_EXPIRED" as const, reason_detail: "approval NONE · not approved yet" };
    const fixture = withSnapshot(s7Fixture("available", { registered: S7_REGISTERED }), (snap) => ({ axes: { ...snap.axes, plan: planAxis(S10_SOURCE) }, available_actions: [...snap.available_actions, dispatch] }));
    await open(fixture);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect((screen.getByRole("button", { name: "Run this batch" }) as HTMLButtonElement).disabled).toBe(true);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Run this batch · approval NONE · not approved yet");
    expect(text).not.toContain("Run this batch · batch finished");
  });

  it("S12-P19 D6: the popover closes on the pick, so a refused dispatch is said once and its row keeps the reason for the next open", async () => {
    const dispatch = affordance({ action_id: "experiments.dispatch_remaining", target_ref: S10_PLAN, effect_class: "RUN_CONTROL" });
    const fixture = withSnapshot(s7Fixture("available", { registered: S7_REGISTERED }), (snap) => ({ axes: { ...snap.axes, plan: planAxis(S10_SOURCE) }, available_actions: [...snap.available_actions, dispatch] }));
    await open(fixture, (url, method) => {
      if (url.endsWith(`/experiments/${S10_XPT}/dispatch`) && method === "POST") return json(409, { error: { code: "DISPATCH_PACING_ACTIVE", message: "Another AI run of yours is still active." }, request_id: "r".repeat(32), details: { active_run_ids: [] } });
      return undefined;
    });
    const live = recordLive();
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Run this batch" }));
    await waitFor(() => expect(posts(`/experiments/${S10_XPT}/dispatch`)).toHaveLength(1));
    const line = "not prepared · another AI run is still active · one node per request · nothing was sent";
    await waitFor(() => expect(live.texts.filter((text) => text.includes(line))).toHaveLength(1));
    live.stop();
    expect(screen.queryByRole("button", { name: "Run this batch" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(document.querySelector("[data-prepare-refusal]")?.textContent).toContain(line);
  });

  it("offered only with the snapshot's `experiments.dispatch_remaining` for this scope's plan: one route-12 POST, the receipt said once, then 04", async () => {
    const dispatch = affordance({ action_id: "experiments.dispatch_remaining", target_ref: S10_PLAN, effect_class: "RUN_CONTROL" });
    const fixture = withSnapshot(s7Fixture("available", { registered: S7_REGISTERED }), (snap) => ({ axes: { ...snap.axes, plan: planAxis(S10_SOURCE) }, available_actions: [...snap.available_actions, dispatch] }));
    await open(fixture, (url, method) => {
      if (url.endsWith(`/experiments/${S10_XPT}/dispatch`) && method === "POST") {
        return json(202, {
          schema_version: "ai_native.dispatch_remaining.v1",
          label: "202 · dispatch intent · not a run",
          approval: {},
          command: { command_id: "cmd_s10batchaaaaaaaaaaaa", state: "DISPATCHING" },
          dispatch: { outcome: "SETTLED", reason_code: null },
          pacing: {},
          replayed: false,
        });
      }
      return undefined;
    });
    const live = recordLive();
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Run this batch" }));
    await waitFor(() => expect(posts(`/experiments/${S10_XPT}/dispatch`)).toHaveLength(1));
    expect(posts(`/experiments/${S10_XPT}/dispatch`)[0].body).toMatchObject({ plan_revision_id: S10_PLAN });
    await waitFor(() => expect(screen.getByTestId("verify-screen")).toBeTruthy());
    live.stop();
    expect(live.texts.filter((text) => text.includes("cmd_s10batchaaaaaaaaaaaa"))).toHaveLength(1);
  });

  it("without the affordance it stays disabled with the S05:112 reason", async () => {
    await open(s7Fixture("recover"));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(document.querySelector("[data-run-batch]")).toBeNull();
    expect(document.body.textContent ?? "").toContain("Run this batch · batch finished · evidence pending");
  });
});

describe("S10-A1 · 05 agent proposals, core idea, exposure facts (DX-295, BR-31, BR-84)", () => {
  const AGENT_OBS = "obs_s10agentaaaaaaaaaaa";
  const agentObservation = () => ({ ...s7Profile().observations[0], record_id: AGENT_OBS, review_status: "PROPOSED" as const, author: { actor_user_id: S7_ACTOR, source: "AGENT" as const }, retracted: null, accepted: null });
  const acceptRow = () => affordance({ action_id: "records.accept", target_ref: null, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" });

  it("an AGENT proposal reads `agent proposal`, Accept asks once in a modal, posts once, and the re-read profile shows the acceptance row", async () => {
    const proposal = agentObservation();
    const profile = s7Profile({ observations: [proposal] });
    const fixture = withSnapshot(s7Fixture("available", { profile }), (snap) => ({ available_actions: [...snap.available_actions, acceptRow()] }));
    await open(fixture, (url, method) => {
      if (url.includes(`/profile-records/${AGENT_OBS}/accept`) && method === "POST") {
        server.fixture = {
          ...server.fixture,
          profile: { ...profile, observations: profile.observations.map((record) => (record.record_id === AGENT_OBS ? { ...record, review_status: "RECORDED" as const, accepted: { acceptance_id: "rac_s10aaaaaaaaaaaaaaaa", actor_user_id: S7_ACTOR, at_utc_ms: 1791000000500 } } : record)) },
        };
        return json(200, { schema_version: "ai_native.record_acceptance.v1", acceptance_id: "rac_s10aaaaaaaaaaaaaaaa", record_id: AGENT_OBS, actor_user_id: S7_ACTOR, at_utc_ms: 1791000000500 });
      }
      return undefined;
    });
    await waitFor(() => expect(document.querySelector(`[data-accept="${AGENT_OBS}"]`)).not.toBeNull());
    expect(document.querySelector(`[data-agent-proposal="${AGENT_OBS}"]`)?.textContent).toBe("agent proposal");
    fireEvent.click(document.querySelector(`[data-accept="${AGENT_OBS}"]`) as HTMLButtonElement);
    const dialog = screen.getByRole("dialog", { name: "Accept proposal" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Keep as proposal" }));
    expect(posts("/accept")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept proposal" }));
    await waitFor(() => expect(document.querySelector(`[data-accepted="${AGENT_OBS}"]`)).not.toBeNull());
    expect(posts("/accept")).toHaveLength(1);
    expect(posts("/accept")[0].body).toHaveProperty("idempotency_key");
    expect(document.querySelector(`[data-accept="${AGENT_OBS}"]`)).toBeNull();
    expect(document.querySelector(`[data-agent-proposal="${AGENT_OBS}"]`)).toBeNull();
  });

  it("a refused accept keeps the proposal and says why in the dialog; with no affordance Accept is disabled with its reason", async () => {
    const profile = s7Profile({ observations: [agentObservation()] });
    const fixture = withSnapshot(s7Fixture("available", { profile }), (snap) => ({ available_actions: [...snap.available_actions, acceptRow()] }));
    await open(fixture, (url, method) =>
      url.includes("/accept") && method === "POST" ? json(409, { error: { code: "RECORD_NOT_ACCEPTABLE", message: "server text" }, request_id: "req_a" }) : undefined,
    );
    await waitFor(() => expect(document.querySelector(`[data-accept="${AGENT_OBS}"]`)).not.toBeNull());
    fireEvent.click(document.querySelector(`[data-accept="${AGENT_OBS}"]`) as HTMLButtonElement);
    const dialog = screen.getByRole("dialog", { name: "Accept proposal" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept proposal" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain("RECORD_NOT_ACCEPTABLE"));
    expect(document.querySelector(`[data-agent-proposal="${AGENT_OBS}"]`)).not.toBeNull();
    cleanup();

    await open(s7Fixture("available", { profile }));
    await waitFor(() => expect(document.querySelector(`[data-accept="${AGENT_OBS}"]`)).not.toBeNull());
    expect((document.querySelector(`[data-accept="${AGENT_OBS}"]`) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent ?? "").toContain("Accept proposal · accept is not offered in this session");
  });

  it("a retracted proposal keeps its body and tombstone and offers no Accept", async () => {
    const retracted = { ...agentObservation(), retracted: { retraction_id: "rtr_s10aaaaaaaaaaaaaaaa", actor_user_id: S7_ACTOR, reason: "agent cited the wrong lane", at_utc_ms: 1791000000600 } };
    const fixture = withSnapshot(s7Fixture("available", { profile: s7Profile({ observations: [retracted] }) }), (snap) => ({ available_actions: [...snap.available_actions, acceptRow()] }));
    await open(fixture);
    await waitFor(() => expect(document.querySelector(`[data-tombstone="${AGENT_OBS}"]`)).not.toBeNull());
    expect(document.querySelector(`[data-accept="${AGENT_OBS}"]`)).toBeNull();
    expect(document.querySelector(`[data-record="${AGENT_OBS}"]`)?.textContent).toContain(retracted.assertion);
  });

  it("the core idea and invariants: rows instead of NOT_RECORDED when approved, drafts approved against the revision read (CAS), a conflict names the current revision", async () => {
    const entry = (entry_id: string, kind: "CORE_IDEA" | "INVARIANT", text: string) => ({ entry_id, workspace_id: "ws1", alpha_id: S7_ALPHA, kind, text, refs: [], author: { actor_user_id: S7_ACTOR, source: "USER" as const }, session_id: SID, created_at_utc_ms: 1791000000700 });
    const core = {
      core_revision: "crv_s10aaaaaaaaaaaaaaaa",
      revision_seq: 1,
      core_idea: entry("cor_s10ideaaaaaaaaaaaaa", "CORE_IDEA", "momentum after a volume shock"),
      invariants: [entry("cor_s10invaaaaaaaaaaaaa", "INVARIANT", "never trade the first bar of a session")],
      approved_by: S7_ACTOR,
      approved_at_utc_ms: 1791000000800,
      drafts: [entry("cor_s10drafaaaaaaaaaaaa", "INVARIANT", "fees always matched")],
      absence: null,
    };
    const approveRow = affordance({ action_id: "profile_core.approve", target_ref: S7_ALPHA, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION" });
    const fixture = withSnapshot(s7Fixture("available", { profile: { ...s7Profile(), core } }), (snap) => ({ available_actions: [...snap.available_actions, approveRow] }));
    await open(fixture, (url, method) =>
      url.includes(`/profiles/${S7_ALPHA}/core/approve`) && method === "POST"
        ? json(409, { error: { code: "CORE_REVISION_CONFLICT", message: "server text" }, request_id: "req_c", details: { current_core_revision: "crv_s10bbbbbbbbbbbbbbbb" } })
        : undefined,
    );
    const panel = await waitFor(() => {
      const found = document.querySelector("[data-core-panel]") as HTMLElement | null;
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(panel.textContent).toContain("momentum after a volume shock · cor_s10ideaaaaaaaaaaaaa");
    expect(panel.textContent).toContain("never trade the first bar of a session · cor_s10invaaaaaaaaaaaaa");
    fireEvent.click(within(panel).getByRole("checkbox", { name: /fees always matched/ }));
    fireEvent.click(within(panel).getByRole("button", { name: "Approve core" }));
    await waitFor(() => expect(panel.querySelector("[data-core-note]")?.textContent).toContain("current crv_s10bbbbbbbbbbbbbbbb"));
    expect(posts("/core/approve")).toHaveLength(1);
    expect(posts("/core/approve")[0].body).toMatchObject({
      expected_core_revision: "crv_s10aaaaaaaaaaaaaaaa",
      core_idea_entry_id: "cor_s10ideaaaaaaaaaaaaa",
      invariant_entry_ids: ["cor_s10invaaaaaaaaaaaaa", "cor_s10drafaaaaaaaaaaaa"],
    });
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    const context = document.querySelector("[data-context-panel]") as HTMLElement;
    expect(context.textContent).toContain("momentum after a volume shock");
    expect(context.textContent).toContain("never trade the first bar of a session");
  });

  it("a core that was never approved reads NOT_RECORDED; a draft needs its text before anything is sent", async () => {
    const core = { core_revision: null, revision_seq: null, core_idea: null, invariants: [], approved_by: null, approved_at_utc_ms: null, drafts: [], absence: "NOT_RECORDED" as const };
    const approveRow = affordance({ action_id: "profile_core.approve", target_ref: S7_ALPHA });
    await open(withSnapshot(s7Fixture("available", { profile: { ...s7Profile(), core } }), (snap) => ({ available_actions: [...snap.available_actions, approveRow] })));
    const panel = await waitFor(() => {
      const found = document.querySelector("[data-core-panel]") as HTMLElement | null;
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(panel.getAttribute("data-core-panel")).toBe("NOT_RECORDED");
    expect(panel.textContent).toContain("NOT_RECORDED · no approved core yet");
    fireEvent.click(within(panel).getByRole("button", { name: "Save draft entry" }));
    expect(panel.querySelector("[data-core-note]")?.textContent).toBe("write the entry first");
    expect(posts("/core-entries")).toHaveLength(0);
  });

  it("Details shows each exposure row's facts with their typed absences; a row without facts says so; no facts key draws nothing", async () => {
    const fixture = s7Fixture("available");
    const facts = {
      schema_version: "ai_native.exposure_facts.v1" as const,
      purpose: "ANALYSIS" as const,
      information_set: "REF_IDENTITY" as const,
      evaluation_unit: { run_id: RUN_A, lane: "HISTORICAL" as const },
      dataset_coverage: { value: null, absence: "NOT_PUBLISHED_BY_READER" as const },
      window_coverage: { value: null, absence: "NOT_PUBLISHED_BY_READER" as const },
      label_coverage: { value: null, absence: "NOT_PUBLISHED_BY_READER" as const },
      source_availability: { value: null, absence: "NOT_PUBLISHED_BY_READER" as const },
      branch: { ref: null, absence: "NO_BRANCH_OBJECT" as const },
      holdout_touch: "EXPOSURE_REQUIRES_REVIEW" as const,
    };
    const base = fixture.exposures.items[0];
    const rows = [
      { ...base, exposure_id: "exp_s10factsaaaaaaaaaa", channel: "PROMPT" as const, facts },
      { ...base, exposure_id: "exp_s10nofactsaaaaaaaa", facts: null },
      { ...base, exposure_id: "exp_s10oldaaaaaaaaaaaa" },
    ];
    await open({ ...fixture, exposures: { ...fixture.exposures, items: rows } });
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    fireEvent.click(await screen.findByRole("button", { name: "Details ›" }));
    await waitFor(() => expect(document.querySelector('[data-exposure-facts="exp_s10factsaaaaaaaaaa"]')).not.toBeNull());
    expect(document.querySelector('[data-exposure-facts="exp_s10factsaaaaaaaaaa"]')?.textContent).toBe(
      `purpose ANALYSIS · information REF_IDENTITY · unit ${RUN_A} · HISTORICAL · dataset NOT_PUBLISHED_BY_READER · window NOT_PUBLISHED_BY_READER · label NOT_PUBLISHED_BY_READER · source NOT_PUBLISHED_BY_READER · branch NO_BRANCH_OBJECT · holdout EXPOSURE_REQUIRES_REVIEW`,
    );
    expect(document.querySelector('[data-exposure-facts="exp_s10nofactsaaaaaaaa"]')?.textContent).toBe("facts not recorded for this row");
    expect(document.querySelector('[data-exposure-facts="exp_s10oldaaaaaaaaaaaa"]')).toBeNull();
  });
});
// end S10-A1
