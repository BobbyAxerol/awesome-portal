/**
 * S9-A1 · an old client survives new enums (`G:1908`, DX-271 FE half).
 *
 * A snapshot, command, activity or attention value the client does not know
 * is drawn as the typed absence `<value> · not supported by this client`
 * (`unsupported`, 01_IA §16.8), or kept out of the screen; it is never drawn
 * as a completed, approved, admitted or running state. Robust on Node 20 UTC:
 * no locale, no clock (no timer is faked because none is needed: every wait
 * is on a read the screen made).
 *
 * S9-F12 (F12-A1-6, was BUG-S9-A1-6): the approval / evidence / review /
 * draft axis chips and an unknown command state read the typed `unknown
 * state` label; the server's raw value is only in Details (the 01 manifest
 * disclosure, the 04 Details drawer), never in the chip.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent, SessionSnapshot } from "../api/types";
import { activityRow, failureLabel, headerActivity, reasonText, snapshotAxisChips, taskChip, taskLabel, UNKNOWN_STATE, unknownActivityRow, unsupported } from "../state/axes";
import { consentCardModel } from "../state/provider";
import { commandView, ctaModel, evidenceWords, headerChip, nextLine, resultRows, resultsStatus, stageChips } from "../state/verify";
import { ev, json, listPage, session, SID, snapshot } from "./fixtures";

const NOT_SUPPORTED = "not supported by this client";
const SUCCESS = /\b(completed|approved|admitted|running|done|succeeded|accepted)\b/i;

const NEW_TASK = "ARCHIVED_V2";
const NEW_EVENT = "turn.rerouted_v2";
const NEW_ATTENTION = "BUDGET_REVIEW_V2";

describe("unknown enum values · pure words", () => {
  it("an unknown Task state is the typed absence, grey, in the chip, the label and the header", () => {
    const chip = taskChip(NEW_TASK);
    expect(chip.value).toBe(unsupported(NEW_TASK));
    expect(chip.value).toContain(NOT_SUPPORTED);
    expect(chip.tone).toBe("grey");
    expect(taskLabel(NEW_TASK)).toContain(NOT_SUPPORTED);
    const header = headerActivity([], NEW_TASK);
    expect(header.label).toContain(NOT_SUPPORTED);
    expect(header.label).not.toMatch(SUCCESS);
    expect(snapshotAxisChips({ ...snapshot().axes, task: NEW_TASK as never })[0].value).toContain(NOT_SUPPORTED);
  });

  it("an unknown failure code and affordance reason are worded as unsupported, never as a success", () => {
    expect(failureLabel("PROVIDER_REROUTED_V2")).toBe(unsupported("PROVIDER_REROUTED_V2"));
    expect(reasonText("AI_NATIVE_REASON_FUTURE_V2")).toBe(unsupported("AI_NATIVE_REASON_FUTURE_V2"));
    expect(failureLabel("PROVIDER_REROUTED_V2")).not.toMatch(SUCCESS);
  });

  it("an unknown activity event is kept as a grey row that says it is not interpreted", () => {
    const row = activityRow({ ...ev(NEW_EVENT as AiNativeEvent["type"], { anything: 1 }, 7) } as AiNativeEvent) ?? unknownActivityRow(7, NEW_EVENT);
    expect(row.label).toContain(NOT_SUPPORTED);
    expect(row.tone).toBe("grey");
    expect(row.label).not.toMatch(SUCCESS);
  });

  it("an unknown command state never resolves to an intent, running or results-ready view", () => {
    const view = commandView("SETTLED_ELSEWHERE_V2");
    expect(["intent", "running", "review"]).not.toContain(view);
    expect(headerChip(view).label).not.toMatch(SUCCESS);
    expect(headerChip(view).tone).not.toBe("green");
    expect(resultsStatus(view)).not.toMatch(SUCCESS);
  });

  it("an unknown evidence state is an absent cell with the typed absence", () => {
    const words = evidenceWords("PUBLISHED_ELSEWHERE_V2");
    expect(words.v).toContain(NOT_SUPPORTED);
    expect(words.absent).toBe(true);
  });

  it("an unknown attention kind opens no consent card (nothing actionable is invented)", () => {
    const axis = { state: "TEST_ADAPTER", model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER", selection_source: "BRIDGE_ORDER", consent_missing_classes: [], egress_policy_digest: null } as unknown as Parameters<typeof consentCardModel>[0];
    const attention = [{ kind: NEW_ATTENTION, ref: "trn_bbbbbbbbbbbbbbbbbbbb" }] as unknown as SessionSnapshot["pending_attention"];
    expect(consentCardModel(axis, attention, null)).toBeNull();
  });
});

// S9-F12 (F12-A1-6)
const NEW_APPROVAL = "DELEGATED_V2";
const NEW_EVIDENCE = "PUBLISHED_ELSEWHERE_V2";
const NEW_REVIEW = "QUEUED_V2";
const NEW_DRAFT = "LINTING_V2";
const NEW_COMMAND = "SETTLED_ELSEWHERE_V2";

describe("unknown enum values · F12-A1-6 typed unknown state", () => {
  it("the approval, evidence, review and draft chips read `unknown state`, grey and absent, the raw value kept only for Details", () => {
    const chips = snapshotAxisChips({ ...snapshot().axes, approval: NEW_APPROVAL, evidence: NEW_EVIDENCE, review: NEW_REVIEW, draft_validation: NEW_DRAFT } as never);
    for (const [axis, raw] of [["approval", NEW_APPROVAL], ["evidence", NEW_EVIDENCE], ["review", NEW_REVIEW], ["draft_validation", NEW_DRAFT]] as const) {
      const chip = chips.find((item) => item.axis === axis);
      expect(chip?.value, axis).toBe(`${UNKNOWN_STATE} · ${NOT_SUPPORTED}`);
      expect(chip?.value).not.toContain(raw);
      expect(chip?.title).not.toContain(raw);
      expect(chip?.tone).toBe("grey");
      expect(chip?.absent).toBe(true);
      expect(chip?.raw).toBe(raw);
    }
  });

  it("known axis values are unchanged and carry no raw value", () => {
    const chips = snapshotAxisChips(snapshot().axes);
    for (const chip of chips) expect(chip.raw ?? null, chip.axis).toBeNull();
    expect(chips.find((chip) => chip.axis === "approval")?.value).toBe(snapshot().axes.approval);
  });

  it("an unknown command state is its own `unsupported` view, never `run link mismatch`, and names no raw value", () => {
    const view = commandView(NEW_COMMAND);
    expect(view).toBe("unsupported");
    expect(commandView("RUN_LINK_MISMATCH")).toBe("mismatch");
    const chip = headerChip(view);
    expect(chip.label).toBe(`${UNKNOWN_STATE} · ${NOT_SUPPORTED}`);
    expect(chip.tone).toBe("grey");
    expect(`${chip.label} ${chip.title}`).not.toMatch(/mismatch/i);
    const cta = ctaModel({ view, plan: null, approveBlocked: null, compileBlocked: null, approving: false, compiling: false });
    expect(cta.enabled).toBe(false);
    expect(cta.reason).not.toMatch(/mismatch/i);
    expect(nextLine(view, null)).not.toMatch(/mismatch/i);
    const words = [
      ...stageChips({ view, plan: null, command: null, runtime: null } as never).map((item) => `${item.label} ${item.detail}`),
      ...resultRows({ view, command: null, lastReconcile: null } as never).map((row) => `${row.k} ${row.v} ${row.note}`),
      resultsStatus(view),
    ].join(" | ");
    expect(words).not.toMatch(/mismatch/i);
    expect(words).not.toContain(NEW_COMMAND);
    expect(words).not.toMatch(SUCCESS);
  });
});
// end S9-F12

/* ------------------------------------------------------------- render */

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_enum_a" }, access: { kind: "unavailable", requestId: null } }) };
});

function serve(snap: SessionSnapshot, items: AiNativeEvent[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/api/v1/research/datasets")) return json(200, { schema_version: "research.dataset-catalog.v1", coverage_rule: "x", datasets: [] });
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, { items: [], page: { has_more: false } });
      if (url.includes("/snapshot")) return json(200, snap);
      if (url.includes("/activity")) {
        const last = items.length > 0 ? items[items.length - 1].sequence : 0;
        return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 });
      }
      if (url.includes("/events")) return new Promise<Response>(() => undefined);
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
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("unknown enum values · 01 screen", () => {
  it("draws an unknown Task state, event type and attention kind as not supported; no completed or approved state appears", async () => {
    const snap = snapshot({
      event_cursor: 1,
      axes: { ...snapshot().axes, task: NEW_TASK as never },
      pending_attention: [{ kind: NEW_ATTENTION, ref: "trn_bbbbbbbbbbbbbbbbbbbb" }] as unknown as SessionSnapshot["pending_attention"],
    });
    serve(snap, [ev(NEW_EVENT as AiNativeEvent["type"], { anything: 1 }, 1)]);
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
    await waitFor(() => expect(screen.getAllByText(new RegExp(NOT_SUPPORTED)).length).toBeGreaterThan(0));
    const root = document.querySelector('[data-screen="01 Start Research"]') as HTMLElement;
    const shown = screen.getAllByText(new RegExp(NOT_SUPPORTED)).map((element) => element.textContent ?? "");
    expect(shown.some((text) => text.includes(NEW_EVENT) || text.includes(NEW_TASK))).toBe(true);
    const chips = [...root.querySelectorAll(".an-chip")].map((chip) => chip.textContent ?? "");
    expect(chips.some((text) => /^(completed|approved|admitted)$/i.test(text.trim()))).toBe(false);
    expect(root.textContent).not.toContain(NEW_ATTENTION);
  });

  // S9-F12 (F12-A1-6)
  it("draws unknown approval / evidence / review / draft values as `unknown state` chips; the raw values appear only in the manifest details", async () => {
    const snap = snapshot({ event_cursor: 0, axes: { ...snapshot().axes, approval: NEW_APPROVAL, evidence: NEW_EVIDENCE, review: NEW_REVIEW, draft_validation: NEW_DRAFT } as never });
    serve(snap, []);
    renderAt(`/research/quantbt/ai-native/s/${SID}`);
    await waitFor(() => expect(document.querySelector('[data-screen="01 Start Research"]')).not.toBeNull());
    fireEvent.click(await screen.findByRole("tab", { name: "Context" }));
    await waitFor(() => expect(document.querySelector('[data-axis="approval"]')).not.toBeNull());
    const manifest = document.querySelector("[data-manifest]") as HTMLElement;
    for (const axis of ["approval", "evidence", "review", "draft_validation"]) {
      const chip = document.querySelector(`[data-axis="${axis}"]`) as HTMLElement;
      expect(chip.textContent, axis).toContain(UNKNOWN_STATE);
    }
    const raws = document.querySelector("[data-axis-raw]") as HTMLElement;
    expect(manifest.contains(raws)).toBe(true);
    for (const raw of [NEW_APPROVAL, NEW_EVIDENCE, NEW_REVIEW, NEW_DRAFT]) {
      expect(raws.textContent).toContain(raw);
      const outside = [...document.querySelectorAll<HTMLElement>("body *")].filter((element) => element.children.length === 0 && (element.textContent ?? "").includes(raw) && !raws.contains(element));
      expect(outside.map((element) => element.outerHTML), raw).toEqual([]);
    }
  });
  // end S9-F12
});

// S10 lead (PV14): the 04 command live line and the 05 review row say the typed words for an unknown state (F13-02, F13-03).
describe("unknown command and review states in announcements and rows (PV14)", () => {
  it("announces an unknown command state with the typed words and keeps a known one verbatim", async () => {
    const { commandAnnouncement } = await import("../state/verify");
    const command = { command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", state: "FUTURE_STATE_X", run_id: null, reason_code: "LOOKUP_UNAVAILABLE_BR14" } as never;
    expect(commandAnnouncement(command, null)).toBe("cmd_aaaaaaaaaaaaaaaaaaaa · unknown state · not supported by this client · LOOKUP_UNAVAILABLE_BR14");
    expect(commandAnnouncement({ command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", state: "ADMITTED", run_id: null, reason_code: null } as never, null)).toBe("cmd_aaaaaaaaaaaaaaaaaaaa · ADMITTED");
  });

  it("reads an unknown review state as the typed words in the 05 review row", async () => {
    const { reviewRow } = await import("../state/readout");
    const readout = { review: { review_id: "rvw_aaaaaaaaaaaaaaaaaaaa", ordinal: 1, budget: { used: 1, limit: 3 } } } as never;
    const row = reviewRow(readout, "FUTURE_STATE_X" as never);
    expect(row.value).toBe("unknown state · not supported by this client · rvw_aaaaaaaaaaaaaaaaaaaa · attempt 1 · attempts used 1 of 3");
    expect(row.value).not.toMatch(/FUTURE_STATE_X/);
  });
});
