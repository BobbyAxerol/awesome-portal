/**
 * S10-A1 · the T-owned FE follow-ups: F13-01 (one 01 region on every tab,
 * DX-296), F13-02 / F13-03 (typed unknown words), F7-15 (Path B reason),
 * F7-19 / F8-06 (conversation projection of PREVIEW_RECEIPT and
 * EXPERIMENT_PLAN cards), F8-02 / F8-03 / F8-05 (new fields verbatim),
 * F5-23 (05 composer chips). F11-03 is in provider.test, F5-20 in
 * readResults.test. No locale, no wall clock.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeCommandRead, AiNativeDispatchAttempt, AiNativeEvent, AiNativeExperimentPlanCard, AiNativeNodeView } from "../api/types";
import { reviewAxisText } from "../state/axes";
import { applyEvent, callKeyOf, EMPTY_PROJECTION } from "../state/conversation";
import { experimentLabel, preflightFactsText, runStatus, UNSUPPORTED_COMMAND } from "../state/verify";
import { announcedState, nodeAnnouncement } from "../state/verifyBatch";
import { DRAFT_FROM_ANALYSIS, draftFromAnalysisNotCitable } from "../state/writeIndicator"; // S11-B1: DRAFTS_IN_S4 replaced (BR-115)
import { AGENT_TRN, ATT, ev, json, listPage, readFixture, session, SID, snapshot, TID, TRN } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";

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

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const agent = (event: AiNativeEvent) => ({ ...event, turn_id: AGENT_TRN, attempt_id: ATT }) as AiNativeEvent;

beforeEach(() => {
  window.sessionStorage.clear();
  FakeEventSource.instances = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S10-A1 · F13-01 (DX-296): 01 says turn activity on every tab through its one region", () => {
  function serveSession(items: AiNativeEvent[]) {
    vi.stubGlobal("EventSource", FakeEventSource);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/v1/research/datasets")) return json(404, {});
        if (url.includes("/snapshot")) return json(200, snapshot({ event_cursor: items.length }));
        if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: items.length, as_of_utc_ms: 1 });
        return json(200, listPage([session()]));
      }),
    );
  }
  const accepted = ({ ...ev("turn.accepted", { turn_id: TRN, task_id: TID, client_message_id: "cm-s10-0001", text: "Why late?", mode: "ASK", created_at_utc_ms: 1760000001000 }, 1), turn_id: TRN, attempt_id: null }) as AiNativeEvent;
  const started = (sequence: number) => agent(ev("turn.started", { step_index: 0, model_profile_ref: "m", runtime_label: "TEST_ADAPTER", capability_revision: "c", bridge_version: "b", continuation_of: "NONE" }, sequence));

  it("keeps exactly one polite region on Conversation, Activity and Context; the history row is not said, a streamed row is, on the Conversation tab", async () => {
    serveSession([accepted, started(2)]);
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const regions = () => document.querySelectorAll('[aria-live="polite"]');
    expect(regions()).toHaveLength(1);
    const region = regions()[0] as HTMLElement;
    expect(region.hasAttribute("data-activity-live")).toBe(true);
    expect(region.textContent).toBe("");
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    await act(async () => {
      source.emit(agent(ev("tool.call.requested", { tool_call_id: "tc_s10_1", name: "research.read_evidence", effect_class: "READ_AUTHORIZED", arguments_complete: true }, 3)));
    });
    await waitFor(() => expect(region.textContent).toContain("tool research.read_evidence"));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(regions()).toHaveLength(1);
    expect(document.querySelector("[data-activity-list]")?.hasAttribute("aria-live")).toBe(false);
    fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(regions()).toHaveLength(1);
  });
});

describe("S10-A1 · F13-02 / F13-03 / F5-23: typed unknown words and the 05 composer chips", () => {
  const node = { node_id: "nod_s10aaaaaaaaaaaaaaaa", node_key: "a.w1", label: null, state: "READY", disposition: "EXECUTE", command: null, reason_code: null, reuse: null } as unknown as AiNativeNodeView;

  it("a command state this client does not know is said as `unknown state · not supported by this client`, never verbatim", () => {
    expect(announcedState("ADMITTED", true)).toBe("ADMITTED");
    expect(announcedState("TELEPORTED", true)).toBe(UNSUPPORTED_COMMAND);
    expect(announcedState("REUSED", false)).toBe("REUSED");
    expect(announcedState("REUSED", true)).toBe(UNSUPPORTED_COMMAND);
    const line = nodeAnnouncement(node, { state: "TELEPORTED" as never, run_id: null, reason_code: null }, null);
    expect(line).toContain(UNSUPPORTED_COMMAND);
    expect(line).not.toContain("TELEPORTED");
  });

  it("the review axis reads its value when known, the typed words when not", () => {
    expect(reviewAxisText("READY")).toEqual({ text: "READY", known: true });
    expect(reviewAxisText("MYSTERY")).toEqual({ text: "unknown state · not supported by this client", known: false });
  });

  it("05 composer offers @chart, @source, @indicator, @selected-range; those the session does not pin are disabled with their reason (F5-23)", async () => {
    const fixture = readFixture("historical");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/v1/quantbt/runs") || url.startsWith("/api/v1/research/runs")) return json(404, {});
        if (url.includes("/exposures")) return json(200, fixture.exposures);
        if (url.includes("/profiles/")) return json(200, fixture.profile);
        if (url.includes("/snapshot")) return json(200, fixture.snapshot);
        if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
        return json(200, listPage([session()]));
      }),
    );
    renderAt(`/research/quantbt/ai-native/read-results/${SID}`);
    for (const label of ["@chart", "@source", "@indicator", "@selected-range"]) {
      const chip = (await screen.findByRole("button", { name: label })) as HTMLButtonElement;
      expect(chip.title.length, label).toBeGreaterThan(0);
    }
    expect((screen.getByRole("button", { name: "@indicator" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "@indicator" }) as HTMLButtonElement).title).toBe("@indicator · not offered on 05 · indicators are read on 02");
    expect((screen.getByRole("button", { name: "@selected-range" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "@chart" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "@run" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("S10-A1 · F7-15, F7-19, F8-06: Path B wording and the conversation projection of authoring and plan cards", () => {
  // S11-B1 (BR-115): the S10 closed reason is replaced by the enabled action; only a non-terminal attempt keeps it closed, with its reason.
  it("Path B `Draft a source from this` no longer promises a later sprint; it is an action, closed only for an attempt it cannot cite", () => {
    expect(DRAFT_FROM_ANALYSIS).toBe("Draft a source from this");
    expect(draftFromAnalysisNotCitable(2, "RUNNING")).not.toMatch(/arrive in S4|NOT_AVAILABLE_IN_WAVE|NO_ANALYSIS_ORIGIN/);
    expect(draftFromAnalysisNotCitable(2, "RUNNING")).toBe("attempt 2 is RUNNING · only a SUCCEEDED or PARTIAL attempt can start a draft");
  });

  it("folds an EXPERIMENT_PLAN card once per tool call and a PREVIEW_RECEIPT card into the authoring cards", () => {
    const plan: AiNativeExperimentPlanCard = {
      kind: "EXPERIMENT_PLAN",
      experiment_id: "xpt_s10aaaaaaaaaaaaaaaa",
      plan_revision_id: "pl_s10aaaaaaaaaaaaaaaaa",
      compilation_status: "READY_TO_APPROVE",
      question: "does the gate change entry timing",
      keeps: ["data", "fees"],
      changes: ["gate"],
      will_run: "2 new runs",
      counts: { planned_nodes: 2, new_runs: 2, reused_runs: 0 },
      runtime: "FIXTURE",
    };
    const completed = (sequence: number, card: unknown, toolCallId: string) =>
      agent(ev("tool.call.completed", { tool_call_id: toolCallId, name: "experiments.prepare", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: "x", card }, sequence));
    const firstPlan = completed(1, plan, "tc_plan_1");
    let projection = applyEvent(EMPTY_PROJECTION, firstPlan);
    projection = applyEvent(projection, completed(2, plan, "tc_plan_1"));
    expect(projection.planCards).toHaveLength(1);
    /* S12-P13: the key is the call's task plus its id. */
    expect(projection.planCards?.[0]).toMatchObject({ key: `plan:${callKeyOf(firstPlan.task_id, "tc_plan_1")}`, toolName: "experiments.prepare", card: plan });
    const preview = { kind: "PREVIEW_RECEIPT", preview_id: "vt_s10aaaaaaaaaaaaaaaaa", draft_id: "dft_s10aaaaaaaaaaaaaaaa", mode: "REFACTOR_PARITY", status: "QUEUED", current: false, source_digest: `sha256:${"ab".repeat(32)}`, label: "Preview — not a QuantBT result" };
    projection = applyEvent(projection, completed(3, preview, "tc_preview_1"));
    expect(projection.authoringCards.map((item) => item.card.kind)).toEqual(["PREVIEW_RECEIPT"]);
    expect(projection.planCards).toHaveLength(1);
  });
});

describe("S10-A1 · F8-02, F8-03, F8-05: the new 04 fields verbatim", () => {
  it("prefers the carried `native_status` over the raw progress body", () => {
    const read = { observation: { progress: { native: { status: "QUEUED" }, native_status: "RUNNING" } } } as unknown as AiNativeCommandRead;
    expect(runStatus(read)).toBe("RUNNING");
    const old = { observation: { progress: { native: { status: "QUEUED" } } } } as unknown as AiNativeCommandRead;
    expect(runStatus(old)).toBe("QUEUED");
  });

  it("prints the preflight facts of the attempt that carried the token, typed absences otherwise", () => {
    const attempt = (patch: Partial<AiNativeDispatchAttempt>) => ({ ordinal: 1, preflight_token: "pft_s10", sent_at_utc_ms: 1, outcome: null, ...patch }) as AiNativeDispatchAttempt;
    expect(preflightFactsText([attempt({})])).toBeNull();
    expect(preflightFactsText([attempt({ preflight: null })])).toBe("preflight facts not published");
    expect(preflightFactsText([attempt({ preflight: { expires_at_utc_ms: null, resource_estimate: null } })])).toBe("expiry not published · resource estimate not published");
    expect(preflightFactsText([attempt({ preflight: { expires_at_utc_ms: null, resource_estimate: { cpu_ms: 1200, lane: "heavy", nested: { a: 1 } } } })])).toBe("expiry not published · cpu_ms 1200 · lane heavy · nested not a scalar");
  });

  it("labels the experiment by its ordinal, keeps the S5 label without one, and reads a published null as its absence", () => {
    expect(experimentLabel(7, { seq: 2 })).toBe("Experiment #7");
    expect(experimentLabel(undefined, { seq: 2 })).toBe("Experiment · rev 2"); // S12-P30A (walk-through #14)
    expect(experimentLabel(null, { seq: 2 })).toBe("Experiment · ordinal not published");
    expect(experimentLabel(undefined, null)).toBe("Experiment · no plan");
  });
});

describe("S10-A1 · scope of the new copy", () => {
  it("adds no tab order, no scrolling focus, no raw colour and no FE number formatting in the S10 sources", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const file of ["../state/live.ts", "../state/profileWrites.ts"]) {
      const source = readFileSync(join(__dirname, file), "utf8");
      expect(source, file).not.toMatch(/tabIndex|tabindex|scrollIntoView|#[0-9a-fA-F]{3,8}\b|toFixed|toLocaleString|Intl\./);
    }
    expect(API).toBe("/api/v1/quantbt/ai-native");
  });
});
