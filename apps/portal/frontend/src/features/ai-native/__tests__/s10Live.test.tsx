/**
 * S10-A1 · live state and control (DX-293, DX-294; S10-B1 BR-40, BR-43,
 * BR-68): the subject of a `snapshot.invalidated` re-reads what it names
 * with its ETag; the analysis poll stops only while the stream is open and
 * the server announced attempt moves; a closed stream puts it back; an
 * unknown subject kind is ignored; `Cancel analysis` on 02 posts once and
 * shows the server's document and outcome; typed refusals; F11-02 maps.
 * No locale, no wall clock: the poll is read through its interval function.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatasetRouteMemory } from "../../../research/datasetClient";
import { AiNativeModule } from "../AiNativeModule";
import { S10_COPY, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { PortalApiError } from "../../../lib/api";
import { REFUSAL_COPY } from "../../../research/researchRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeAnalysis, AiNativeAnalysisCancelResult, AiNativeEvent, InvalidationReason, PendingAttention } from "../api/types";
import {
  ATTENTION_WORDS,
  attentionWords,
  eventCovers,
  INVALIDATION_READS,
  liveKey,
  nextLive,
  noteLive,
  readsOf,
  subjectKeys,
  subjectOf,
  type LiveState,
} from "../state/live";
import { analysisPoll } from "../state/useAnalysis";
import { CANCEL_ANALYSIS_IDLE, CANCEL_ANALYSIS_LABEL, cancelOutcomeText } from "../state/writeIndicator";
import { analysisDoc, analysisList, AN_STUDY, ANA, attempt, ev, json, listPage, MKT, session, SID, writeFixture, type WriteFixture } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const LIVE_SAMPLES = join(process.cwd(), "..", "..", "..", "packages", "contracts", "ai-native", "live", "samples");
const liveSample = <T,>(name: string): T => JSON.parse(readFileSync(join(LIVE_SAMPLES, `${name}.json`), "utf8")) as T;

type Call = { url: string; method: string; body: unknown; ifNoneMatch: string | null };
let calls: Call[] = [];

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, ((message: MessageEvent<string>) => void)[]>();
  onmessage: ((message: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(name: string, listener: (message: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  close() {}
  emit(data: unknown) {
    for (const listener of this.listeners.get("ai_native.event") ?? []) listener({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
}

const running = (patch: Partial<AiNativeAnalysis> = {}): AiNativeAnalysis =>
  analysisDoc({
    status: "RUNNING",
    attempts: [attempt({ status: "RUNNING", ended_at_utc_ms: null, transitions: [{ status: "QUEUED", at_utc_ms: 1760000010000, reason_code: null }, { status: "RUNNING", at_utc_ms: 1760000010100, reason_code: null }] })],
    artifacts: [],
    episode_set: null,
    etag: "\"an-running-1\"",
    ...patch,
  });

type Override = (url: string, method: string, body: unknown) => Response | undefined;

function serve(fixture: WriteFixture, extra?: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method, body, ifNoneMatch: headers["If-None-Match"] ?? null });
      const answer = extra?.(url, method, body);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "m", datasets: [] });
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, fixture.bars, { ETag: fixture.bars.etag });
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, fixture.binding);
      if (url.startsWith(`${API}/analyses?`)) return json(200, analysisList(fixture.analyses));
      const doc = fixture.analyses.find((item) => url.startsWith(`${API}/analyses/${item.analysis_id}`));
      if (doc && method === "GET") return json(200, doc, { ETag: doc.etag });
      if (url.includes("/exposures")) return json(200, fixture.exposures);
      if (url.includes("/snapshot")) return json(200, fixture.snapshot);
      if (url.includes("/activity")) {
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: fixture.activity, next_after_seq: null, has_more: false, event_cursor: fixture.activity.length, as_of_utc_ms: 1 });
      }
      return json(200, listPage([session()]));
    }),
  );
}

let client: QueryClient;

function renderWrite() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/research/quantbt/ai-native/write/${SID}`]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function liveOf(): LiveState | null {
  const entry = client.getQueryCache().findAll().find((query) => query.queryKey.includes("live") && query.queryKey.includes(SID));
  return (entry?.state.data as LiveState | undefined) ?? null;
}

const analysisGets = () => calls.filter((call) => call.method === "GET" && call.url === `${API}/analyses/${AN_STUDY}`);

beforeEach(() => {
  window.sessionStorage.clear();
  resetDatasetRouteMemory();
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S10-A1 · F11-02 maps (exhaustive by type)", () => {
  it("names the reads of every invalidation reason, the two S10 reasons included; an unknown reason reads the snapshot only", () => {
    const reasons: InvalidationReason[] = ["CONTEXT_UPDATED", "INTERACTION_CHANGED", "TASK_STATE_CHANGED", "ATTEMPT_ENDED", "AUTHORING_CHANGED", "EXPERIMENT_CHANGED", "REVIEW_CHANGED", "PROVIDER_CHANGED", "CONSENT_CHANGED", "ANALYSIS_CHANGED", "SELECTION_CHANGED",
      /* S11-C2 (B4-F15-05) */ "BRANCH_CHANGED"];
    expect(Object.keys(INVALIDATION_READS).sort()).toEqual([...reasons].sort());
    for (const reason of reasons) expect(INVALIDATION_READS[reason]).toContain("snapshot");
    expect(readsOf("ANALYSIS_CHANGED")).toContain("subject");
    expect(readsOf("PROVIDER_CHANGED")).toContain("provider");
    expect(readsOf("CONSENT_CHANGED")).toContain("provider");
    expect(readsOf("SOMETHING_NEW")).toEqual(["snapshot"]);
  });

  it("words every pending-attention kind; an unknown kind reads the typed unknown words, never its raw value", () => {
    const kinds: PendingAttention["kind"][] = ["INTERACTION", "PROVIDER_FAILED", "STOPPED", "EXPERIMENT", "EGRESS_CONSENT"];
    expect(Object.keys(ATTENTION_WORDS).sort()).toEqual([...kinds].sort());
    expect(attentionWords("EGRESS_CONSENT")).toBe(ATTENTION_WORDS.EGRESS_CONSENT);
    expect(attentionWords("NEW_KIND")).toBe("unknown state · not supported by this client");
  });
});

describe("S10-A1 · subjects and the live state (DX-293)", () => {
  it("maps each subject of the B1 samples to the reads it names, and ignores a kind this client does not know", () => {
    const analysisEvent = liveSample<AiNativeEvent>("event.snapshot-invalidated.analysis");
    const commandEvent = liveSample<AiNativeEvent>("event.snapshot-invalidated.command");
    const analysis = subjectOf(analysisEvent);
    const command = subjectOf(commandEvent);
    expect(analysis?.kind).toBe("ANALYSIS_ATTEMPT");
    expect(subjectKeys("u", "w", SID, analysis!)).toEqual([aiNativeKeys.analysis("u", "w", analysis!.parent_id as string), aiNativeKeys.analyses("u", "w", SID)]);
    expect(subjectKeys("u", "w", SID, command!)).toEqual([aiNativeKeys.command("u", "w", command!.id), aiNativeKeys.experiment("u", "w", command!.parent_id as string)]);
    // S11-C2 (B4-F15-05): BRANCH is a known subject kind now; the unknown kind of this check is FUTURE_KIND.
    const unknown = { ...analysisEvent, payload: { ...(analysisEvent.payload as object), subject: { kind: "FUTURE_KIND", id: "brn_aaaaaaaaaaaaaaaaaaaa", parent_id: null, revision: 1, state: null } } } as unknown as AiNativeEvent;
    expect(subjectOf(unknown)).toBeNull();
    expect(subjectOf(ev("snapshot.invalidated", { snapshot_revision: 5, reason_code: "TASK_STATE_CHANGED" }, 2))).toBeNull();
  });

  it("covers a kind only while the stream is open and the server announced it in this session", () => {
    const opened = nextLive(null, SID, { transport: "open" });
    expect(eventCovers(opened, "ANALYSIS_ATTEMPT")).toBe(false);
    const announced = nextLive(opened, SID, { subject: "ANALYSIS_ATTEMPT" });
    expect(eventCovers(announced, "ANALYSIS_ATTEMPT")).toBe(true);
    expect(eventCovers(announced, "COMMAND")).toBe(false);
    expect(nextLive(announced, SID, { subject: "ANALYSIS_ATTEMPT" })).toBe(announced);
    expect(eventCovers(nextLive(announced, SID, { transport: "reconnecting" }), "ANALYSIS_ATTEMPT")).toBe(false);
    expect(eventCovers(nextLive(announced, "ses_bbbbbbbbbbbbbbbbbbbb", {}), "ANALYSIS_ATTEMPT")).toBe(false);
  });

  it("stops the analysis poll only while an event covers it, and a closed stream re-reads the active analyses", () => {
    const local = new QueryClient();
    const poll = analysisPoll(local, "u", "w");
    const active = { body: running(), etag: "\"an-running-1\"", unchanged: 0 };
    expect(poll.refetchInterval?.(active)).toBe(1000);
    noteLive(local, "u", "w", SID, { transport: "open" });
    expect(poll.refetchInterval?.(active)).toBe(1000);
    noteLive(local, "u", "w", SID, { subject: "ANALYSIS_ATTEMPT" });
    expect(poll.refetchInterval?.(active)).toBe(false);
    const spy = vi.spyOn(local, "invalidateQueries");
    noteLive(local, "u", "w", SID, { transport: "closed" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(poll.refetchInterval?.(active)).toBe(1000);
    expect(local.getQueryData(liveKey("u", "w", SID))).toMatchObject({ open: false, announces: ["ANALYSIS_ATTEMPT"] });
  });

  it("02: an ANALYSIS_CHANGED subject re-reads that analysis with its ETag and marks the kind announced; an unknown subject reads nothing", async () => {
    const fixture = { ...writeFixture("study"), analyses: [running()] };
    serve(fixture);
    renderWrite();
    await waitFor(() => expect(document.querySelector(`[data-analysis-card="${AN_STUDY}"] [data-status-chip]`)?.textContent).toBe("RUNNING"));
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    const before = analysisGets().length;
    await act(async () => {
      // S11-C2 (B4-F15-05): BRANCH is a known subject kind now; the unknown kind of this check is FUTURE_KIND.
      source.emit({ ...ev("snapshot.invalidated", { snapshot_revision: 9, reason_code: "ANALYSIS_CHANGED", subject: { kind: "FUTURE_KIND", id: "brn_aaaaaaaaaaaaaaaaaaaa", parent_id: AN_STUDY, revision: 3, state: "X" } }, 2) });
    });
    expect(analysisGets().length).toBe(before);
    await act(async () => {
      source.emit({ ...ev("snapshot.invalidated", { snapshot_revision: 10, reason_code: "ANALYSIS_CHANGED", subject: { kind: "ANALYSIS_ATTEMPT", id: ANA(1), parent_id: AN_STUDY, revision: 3, state: "CANCELLED" } }, 3) });
    });
    await waitFor(() => expect(analysisGets().length).toBeGreaterThan(before));
    expect(analysisGets()[analysisGets().length - 1].ifNoneMatch).toBe("\"an-running-1\"");
    expect(liveOf()?.announces).toEqual(["ANALYSIS_ATTEMPT"]);
  });
});

describe("S10-A1 · Cancel analysis on 02 (BR-43, DX-294)", () => {
  const cancelAnswer = (outcome: AiNativeAnalysisCancelResult["outcome"], analysis: AiNativeAnalysis): AiNativeAnalysisCancelResult => ({
    ...liveSample<AiNativeAnalysisCancelResult>("analysis-cancel.cancelled"),
    analysis_id: analysis.analysis_id,
    attempt_id: analysis.attempts[0].attempt_id,
    attempt_ordinal: 1,
    outcome,
    replayed: false,
    analysis,
  });

  it("posts `{}` once to the newest attempt and shows the server's document and outcome; nothing is marked cancelled before the answer", async () => {
    const doc = running();
    const after = running({ etag: "\"an-running-2\"" });
    const fixture = { ...writeFixture("study"), analyses: [doc] };
    let release: (response: Response) => void = () => undefined;
    serve(fixture, (url, method) =>
      method === "POST" && url === `${API}/analyses/${AN_STUDY}/attempts/1/cancel` ? (new Promise<Response>((resolve) => (release = resolve)) as unknown as Response) : undefined,
    );
    renderWrite();
    const card = await waitFor(() => {
      const found = document.querySelector(`[data-analysis-card="${AN_STUDY}"]`) as HTMLElement | null;
      expect(found?.querySelector("[data-status-chip]")?.textContent).toBe("RUNNING");
      return found as HTMLElement;
    });
    fireEvent.click(within(card).getByRole("button", { name: CANCEL_ANALYSIS_LABEL }));
    const posts = calls.filter((call) => call.method === "POST" && call.url.endsWith("/cancel"));
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({});
    expect(card.querySelector("[data-status-chip]")?.textContent).toBe("RUNNING");
    await act(async () => {
      release(json(202, cancelAnswer("CANCEL_REQUESTED", after)));
    });
    await waitFor(() => expect(card.querySelector("[data-analysis-cancel-note]")?.textContent).toBe(cancelOutcomeText({ outcome: "CANCEL_REQUESTED", attempt_ordinal: 1, replayed: false })));
    expect(card.querySelector("[data-status-chip]")?.textContent).toBe("RUNNING");
  });

  it("keeps the answer's document validator, so the ANALYSIS_ATTEMPT event after a cancel revalidates it with If-None-Match (found by the A1 lane)", async () => {
    const doc = running();
    const after = running({ etag: "\"an-running-2\"" });
    const fixture = { ...writeFixture("study"), analyses: [doc] };
    serve(fixture, (url, method) => (method === "POST" && url === `${API}/analyses/${AN_STUDY}/attempts/1/cancel` ? json(202, cancelAnswer("CANCEL_REQUESTED", after)) : undefined));
    renderWrite();
    const card = await waitFor(() => {
      const found = document.querySelector(`[data-analysis-card="${AN_STUDY}"]`) as HTMLElement | null;
      expect(found?.querySelector("[data-status-chip]")?.textContent).toBe("RUNNING");
      return found as HTMLElement;
    });
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    fireEvent.click(within(card).getByRole("button", { name: CANCEL_ANALYSIS_LABEL }));
    await waitFor(() => expect(card.querySelector("[data-analysis-cancel-note]")).not.toBeNull());
    const before = analysisGets().length;
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    await act(async () => {
      source.emit({ ...ev("snapshot.invalidated", { snapshot_revision: 11, reason_code: "ANALYSIS_CHANGED", subject: { kind: "ANALYSIS_ATTEMPT", id: ANA(1), parent_id: AN_STUDY, revision: 4, state: "RUNNING" } }, 4) });
    });
    await waitFor(() => expect(analysisGets().length).toBeGreaterThan(before));
    expect(analysisGets()[analysisGets().length - 1].ifNoneMatch).toBe("\"an-running-2\"");
  });

  it("a terminal attempt refuses with its typed words; a terminal analysis offers no cancel, with its reason", async () => {
    const fixture = { ...writeFixture("study"), analyses: [running()] };
    serve(fixture, (url, method) =>
      method === "POST" && url.endsWith("/cancel") ? json(409, { error: { code: "ANALYSIS_ATTEMPT_TERMINAL", message: "server text" }, request_id: "req_1" }) : undefined,
    );
    renderWrite();
    const card = await waitFor(() => {
      const found = document.querySelector(`[data-analysis-card="${AN_STUDY}"]`) as HTMLElement | null;
      expect(found?.querySelector("[data-status-chip]")?.textContent).toBe("RUNNING");
      return found as HTMLElement;
    });
    fireEvent.click(within(card).getByRole("button", { name: CANCEL_ANALYSIS_LABEL }));
    await waitFor(() => expect(card.querySelector("[data-analysis-refusal]")?.textContent).toContain(S10_COPY.attemptTerminal));
    cleanup();

    serve({ ...writeFixture("study"), analyses: [analysisDoc()] });
    renderWrite();
    const done = await waitFor(() => {
      const found = document.querySelector(`[data-analysis-card="${AN_STUDY}"]`) as HTMLElement | null;
      expect(found?.querySelector("[data-status-chip]")?.textContent).toBe("SUCCEEDED");
      return found as HTMLElement;
    });
    const button = within(done).getByRole("button", { name: CANCEL_ANALYSIS_LABEL }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(done.textContent).toContain(CANCEL_ANALYSIS_IDLE);
  });

  it("words the three outcomes and the S10 refusal codes by kind (never the server's sentence)", () => {
    expect(cancelOutcomeText({ outcome: "CANCELLED", attempt_ordinal: 2, replayed: false })).toBe("CANCELLED · attempt 2 · the queued attempt will not run · its slot is released");
    expect(cancelOutcomeText({ outcome: "ALREADY_CANCELLED", attempt_ordinal: 1, replayed: true })).toBe("ALREADY_CANCELLED · attempt 1 · already cancelled · nothing changed · replayed");
    const cases: [string, number, string, string][] = [
      ["ANALYSIS_ATTEMPT_TERMINAL", 409, "stale", S10_COPY.attemptTerminal],
      ["ANALYSIS_CANCEL_NOT_AVAILABLE", 409, "terminal", S10_COPY.cancelNotAvailable],
      ["AI_NATIVE_SEND_ACTION_NOT_ENABLED", 409, "unavailable", S10_COPY.sendActionNotEnabled],
      ["AI_NATIVE_CONTEXT_V1_NOT_ENABLED", 404, "unavailable", S10_COPY.contextV1NotEnabled],
      ["AI_NATIVE_SELECTION_INVALID", 400, "terminal", S10_COPY.selectionInvalid],
      ["AI_NATIVE_SELECTION_NOT_FOUND", 404, "denied", REFUSAL_COPY.denied],
      ["RECORD_NOT_ACCEPTABLE", 409, "stale", S10_COPY.recordNotAcceptable],
      ["CORE_ENTRY_INVALID", 422, "terminal", S10_COPY.coreEntryInvalid],
      ["CORE_REVISION_CONFLICT", 409, "stale", S10_COPY.coreRevisionConflict],
    ];
    for (const [code, status, state, message] of cases) {
      const refusal = toAiNativeRefusal(new PortalApiError("server text", status, code, "req_1"));
      expect(refusal.state, code).toBe(state);
      expect(refusal.message, code).toBe(message);
      expect(refusal.message, code).not.toContain("server text");
    }
  });
});
