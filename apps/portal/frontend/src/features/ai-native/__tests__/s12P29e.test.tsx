/**
 * S12-P29E · follow-ups of P29A…P29D: the way back survives the first Send, a reply follows the same read-after-receipt rule as a send (F26),
 * a part that is off names the server's switch, and the alpha a QuantBT screen holds reaches 06 and 05 without a write.
 *
 * UI_FIXTURE lane (fetch stubs, jsdom): nothing here is a real-lane receipt.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { AI_NATIVE_COPY, ANALYSIS_COPY, EXPERIMENT_COPY, toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { SessionSnapshot } from "../api/types";
import { PortalApiError } from "../../../lib/api";
import { aiNativeEntryPath, ENTRY_REF_REFUSED, entryAlphaOf, resolveEntry } from "../state/returnContext";
import { reasonText } from "../state/axes";
import { affordance, ev, json, listPage, r3Sources, session, SID, snapshot, TID, TRN } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const INTERACTION = "int_aaaaaaaaaaaaaaaaaaaa";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((message: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  close(): void {}
}

const CARD = {
  schema_version: "ai_native.user_interaction.v1",
  interaction_id: INTERACTION,
  task_id: TID,
  turn_id: TRN,
  revision: 1,
  context_revision: 1,
  kind: "clarification",
  status: "AWAITING_USER",
  title: "Choose what to check first",
  questions: [{ id: "focus", type: "single_choice", prompt: "Which one?", options: [{ id: "gate", label: "Gate timing" }], allow_free_text: false, required: false }],
  effect: "CONTEXT_ONLY",
  answers: null,
  answered_at_utc_ms: null,
  created_at_utc_ms: 1760000000000,
};
const REPLIED = { schema_version: "ai_native.interaction_reply.v1", interaction: { ...CARD, status: "ANSWERED", answers: [{ question_id: "focus", option_ids: ["gate"], free_text: null }], answered_at_utc_ms: 1760000000001 }, turn: null, replayed: false };
const BUSY_ROW = affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: "task RUNNING · stop it or wait for the reply" });

interface World {
  busy: boolean;
  hold: boolean;
  holds: ((value?: unknown) => void)[];
}

let calls: { url: string; method: string; body: unknown }[] = [];
const of = (part: string) => calls.filter((call) => call.url.includes(part));
const worldSnapshot = (world: World): SessionSnapshot =>
  snapshot({ event_cursor: 1, available_actions: [world.busy ? BUSY_ROW : affordance(), affordance({ action_id: "interactions.reply", effect_class: "CONTEXT_ONLY" })] });

function serve(world: World, extra: (url: string, method: string) => Response | undefined = () => undefined) {
  calls = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      const answered = extra(url, method);
      if (answered) return answered;
      if (url.endsWith("/reply") && method === "POST") {
        world.busy = true;
        return json(200, REPLIED);
      }
      if (url === `${API}/sessions` && method === "POST") return json(201, { schema_version: "ai_native.session_create.v1", session: session({ task_state: null }), replayed: false });
      if (url.includes("/messages") && method === "POST") return json(202, { schema_version: "ai_native.turn_receipt.v1", replayed: false, turn: { turn_id: "trn_cccccccccccccccccccc", task_id: TID, session_id: SID, role: "USER", client_message_id: "cm", text: "x", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1, completed_at_utc_ms: 1 }, task: { task_id: TID, session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null }, attempt: { attempt_id: "att_cccccccccccccccccccc", turn_id: "trn_aaaaaaaaaaaaaaaaaaaa", ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null } });
      if (url.includes("/snapshot")) {
        if (world.hold) await new Promise((resolve) => world.holds.push(resolve));
        return json(200, worldSnapshot(world));
      }
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [ev("interaction.requested", { interaction: CARD }, 1)], next_after_seq: null, has_more: false, event_cursor: 1, as_of_utc_ms: 1 });
      if (url.startsWith(`${API}/sessions`)) return json(200, listPage([session()]));
      return json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
    }),
  );
}

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="*" element={<Link to="/somewhere">elsewhere</Link>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const reasonOf = (button: HTMLElement) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
const backLink = () => document.querySelector("[data-return-link]");

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  FakeEventSource.instances = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P29E · the way back after the first Send", () => {
  const entry = aiNativeEntryPath("ai_native_start", { run: "run_1", from: "evidence_hub", fromRef: "run_1" });

  it("the return context the entry accepted stays on the session the first Send opens", async () => {
    serve({ busy: false, hold: false, holds: [] });
    open(entry);
    await waitFor(() => expect(backLink()?.textContent).toContain("Back to Evidence Hub"));
    fireEvent.change(await screen.findByRole("textbox", { name: "Message" }), { target: { value: "first" } });
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await screen.findByText(/snapshot 4/);
    expect(backLink()?.textContent).toContain("Back to Evidence Hub");
    expect(backLink()?.getAttribute("href")).toBe("/research/quantbt/runs/run_1/evidence");
  });

  it("a first Send with no accepted origin draws no way back", async () => {
    serve({ busy: false, hold: false, holds: [] });
    open(aiNativeEntryPath("ai_native_start"));
    fireEvent.change(await screen.findByRole("textbox", { name: "Message" }), { target: { value: "first" } });
    await act(async () => {
      fireEvent.click(send());
    });
    await waitFor(() => expect(of("/messages")).toHaveLength(1));
    await screen.findByText(/snapshot 4/);
    expect(backLink()).toBeNull();
  });
});

describe("S12-P29E F26 · a reply follows the same rule as a send", () => {
  it("an accepted reply keeps Send busy until a read that starts after the receipt answers, then Send carries the server's reason", async () => {
    const world: World = { busy: false, hold: false, holds: [] };
    serve(world);
    open(`/research/quantbt/ai-native/s/${SID}`);
    await screen.findByText("Choose what to check first");
    await screen.findByText(/snapshot 4/);
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.change(box(), { target: { value: "later" } });
    fireEvent.click(screen.getByRole("radio", { name: "Gate timing" }));
    const reads = of("/snapshot").length;
    world.hold = true;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    });
    await waitFor(() => expect(of("/reply")).toHaveLength(1));
    await waitFor(() => expect(of("/snapshot").length).toBe(reads + 1));
    expect(send().disabled).toBe(true);
    expect(send().getAttribute("aria-busy")).toBe("true");
    world.hold = false;
    await act(async () => {
      world.holds.splice(0).forEach((release) => release());
    });
    await waitFor(() => expect(reasonOf(send())).toContain(`Send · ${reasonText("AI_NATIVE_REASON_TASK_BUSY")}`));
    expect(send().disabled).toBe(true);
    expect(send().getAttribute("aria-busy")).toBeNull();
    expect(box().value).toBe("later");
  });
});

describe("S12-P29E · a part that is off names the server's switch", () => {
  const SENTENCE = "Your workspace and access are not the cause; an operator has to turn it on.";

  it.each([
    ["AI_NATIVE_DRAFTS_NOT_ENABLED", AI_NATIVE_COPY.notEnabled],
    ["AI_NATIVE_AUTHORING_NOT_ENABLED", AI_NATIVE_COPY.notEnabled],
    ["AI_NATIVE_PREVIEW_NOT_ENABLED", AI_NATIVE_COPY.notEnabled],
    ["AI_NATIVE_ANALYSIS_NOT_ENABLED", ANALYSIS_COPY.notEnabled],
    ["AI_NATIVE_EXPERIMENTS_NOT_ENABLED", EXPERIMENT_COPY.notEnabled],
  ])("%s says the switch, never the workspace", (code, sentence) => {
    const message = toAiNativeRefusal(new PortalApiError("off", 404, code, null)).message;
    expect(message).toBe(sentence);
    expect(message).toContain("switched off on this server");
    expect(message).toContain(SENTENCE);
    expect(message).not.toContain("current workspace");
  });

  it("the parts keep what still works; the module's own sentence stays apart", () => {
    expect(ANALYSIS_COPY.notEnabled).toContain("Chat still works.");
    expect(EXPERIMENT_COPY.notEnabled).toContain("Chat still works.");
    expect(AI_NATIVE_COPY.notEnabled).not.toBe(AI_NATIVE_COPY.moduleOff);
  });
});

const ALPHA = "alpha-carried";
const OTHER = "alpha-other";
const version = (alpha_id: string, alpha_version_id: string, version_label: string) => ({ alpha_id, alpha_version_id, version_label, lifecycle_state: "REGISTERED" });
const entryQuery = (path: string) => new URLSearchParams(path.split("?")[1]);
const writes = () => calls.filter((call) => call.method !== "GET");

describe("S12-P29E R3 / R4 · the entry's alpha", () => {
  it("travels percent-encoded, is opaque, and is carried only to a cold 06 or 05; no route is built from it", () => {
    const path = aiNativeEntryPath("ai_native_next", { alpha: "a/b c", from: "attempt_lineage", fromRef: "a/b c" });
    expect(path).toContain("alpha=a%2Fb+c");
    const entry = resolveEntry(entryQuery(path));
    expect(entry).toMatchObject({ kind: "open", path: "/research/quantbt/ai-native/next", entryAlpha: "a/b c" });
    expect(resolveEntry(entryQuery(aiNativeEntryPath("ai_native_read", { alpha: ALPHA })))).toMatchObject({ kind: "open", path: "/research/quantbt/ai-native/read-results", entryAlpha: ALPHA });
    expect(resolveEntry(entryQuery(aiNativeEntryPath("ai_native_start", { alpha: ALPHA })))).not.toHaveProperty("entryAlpha");
    expect(resolveEntry(entryQuery(aiNativeEntryPath("ai_native_next", { alpha: ALPHA, ref: SID })))).not.toHaveProperty("entryAlpha");
  });

  it("validated like `ref`: control characters or an oversized id open nothing", () => {
    expect(resolveEntry(new URLSearchParams({ target: "ai_native_next", alpha: "a\u0007b" }))).toEqual({ kind: "refused", reason: ENTRY_REF_REFUSED });
    expect(resolveEntry(new URLSearchParams({ target: "ai_native_read", alpha: "a".repeat(257) }))).toEqual({ kind: "refused", reason: ENTRY_REF_REFUSED });
  });

  it("history state is not trusted either", () => {
    expect(entryAlphaOf({ entry_alpha_ref: ALPHA })).toBe(ALPHA);
    expect(entryAlphaOf(null)).toBeNull();
    expect(entryAlphaOf({ entry_alpha_ref: 7 })).toBeNull();
    expect(entryAlphaOf({ entry_alpha_ref: "a\u0000" })).toBeNull();
    expect(entryAlphaOf({ entry_alpha_ref: "" })).toBeNull();
  });
});

describe("S12-P29E R3 · 06 opens with the alpha selected", () => {
  const world = (): World => ({ busy: false, hold: false, holds: [] });
  const openNext = async (alpha: string, sources: (url: string) => Response) => {
    serve(world(), (url) => (url.startsWith(`${API}/authoring/sources`) ? sources(url) : undefined));
    open(aiNativeEntryPath("ai_native_next", { alpha, from: "attempt_lineage", fromRef: alpha }));
    await waitFor(() => expect(document.querySelector("[data-next-picker]")).not.toBeNull());
  };
  const line = () => document.querySelector("[data-next-entry-alpha]");

  it("its versions lead the picker, marked, in the server's order; nothing is created, pinned or written until a click", async () => {
    await openNext(ALPHA, (url) => json(200, r3Sources([], url.includes("alpha_id=") ? [version(ALPHA, "av_one", "1.0.0"), version(ALPHA, "av_two", "1.1.0")] : [version(OTHER, "av_other", "2.0.0"), version(ALPHA, "av_one", "1.0.0")])));
    await waitFor(() => expect(line()?.textContent).toBe(`${ALPHA} · selected · 2 registered versions · pick the version to start from · nothing is created until you do`));
    const rows = [...document.querySelectorAll("[data-pick-version]")].map((row) => row.getAttribute("data-pick-version"));
    expect(rows).toEqual(["av_one", "av_two", "av_other"]);
    expect([...document.querySelectorAll("[data-pick-selected]")].map((row) => row.getAttribute("data-pick-version"))).toEqual(["av_one", "av_two"]);
    expect(document.querySelector("[data-library-open]")?.textContent).toContain(ALPHA);
    expect(document.body.textContent).toContain(`${ALPHA} is selected.`);
    expect(of(`alpha_id=${ALPHA}`)).toHaveLength(1);
    expect(writes()).toEqual([]);
    expect(of("/sessions/")).toEqual([]);
  });

  it("an alpha past the workspace's first page is found by the route's filter, with no click", async () => {
    await openNext(ALPHA, (url) =>
      url.includes("alpha_id=")
        ? json(200, r3Sources([], [version(ALPHA, "av_late", "9.0.0")]))
        : json(200, { ...r3Sources([], []), registered: { availability: "AVAILABLE", entries: [version(OTHER, "av_other", "2.0.0")], total: 500, next_cursor: "c2", absence: null } }),
    );
    await waitFor(() => expect(line()?.textContent).toContain(`${ALPHA} · selected · 1 registered version · `));
    expect(document.querySelector("[data-pick-selected]")?.getAttribute("data-pick-version")).toBe("av_late");
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  });

  it("more versions than a page: the count says it is partial, Next page stays, and its cursor keeps the filter", async () => {
    await openNext(ALPHA, (url) =>
      url.includes("registered_cursor=c2")
        ? json(200, { ...r3Sources([], []), registered: { availability: "AVAILABLE", entries: [version(ALPHA, "av_two", "2.0.0")], total: 2, next_cursor: null, absence: null } })
        : url.includes("alpha_id=")
          ? json(200, { ...r3Sources([], []), registered: { availability: "AVAILABLE", entries: [version(ALPHA, "av_one", "1.0.0")], total: 2, next_cursor: "c2", absence: null } })
          : json(200, r3Sources([], [])),
    );
    await waitFor(() => expect(line()?.textContent).toContain(`${ALPHA} · selected · 1 of 2 registered versions read · `));
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(line()?.textContent).toContain(`${ALPHA} · selected · 2 registered versions · `));
    expect(of("registered_cursor=c2")[0].url).toContain(`alpha_id=${ALPHA}`);
    expect([...document.querySelectorAll("[data-pick-selected]")].map((row) => row.getAttribute("data-pick-version"))).toEqual(["av_one", "av_two"]);
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("a built-in alpha is selected but offers no version: the words do not send the person to pick one", async () => {
    await openNext(ALPHA, (url) => json(200, r3Sources([], url.includes("alpha_id=") ? [{ alpha_id: ALPHA }] : [{ alpha_id: ALPHA }, version(OTHER, "av_other", "2.0.0")])));
    await waitFor(() => expect(line()?.textContent).toBe(`${ALPHA} · selected · built-in · not editable in this loop · pick another parent`));
    expect(document.querySelector("[data-pick-selected]")?.textContent).toContain("built-in");
    expect(document.body.textContent).not.toContain("Pick the version to start from");
    expect(document.body.textContent).toContain("No source is open.");
    expect(writes()).toEqual([]);
  });

  it("a wrong alpha reads as a typed absence once every page is read; the picker stays usable", async () => {
    await openNext("alpha-wrong", (url) => json(200, r3Sources([], url.includes("alpha_id=") ? [] : [version(OTHER, "av_other", "2.0.0")])));
    await waitFor(() => expect(line()?.textContent).toBe("alpha-wrong · NOT_FOUND · no registered version of this alpha in workspace ws1, the one AI Native read"));
    expect(line()?.getAttribute("role")).toBe("status");
    expect(document.querySelector("[data-pick-selected]")).toBeNull();
    expect(document.querySelector("[data-pick-version='av_other']")).not.toBeNull();
    expect(document.body.textContent).toContain("No source is open.");
  });

  it("an unreadable registry names the alpha and the server's code, never a blank", async () => {
    await openNext(ALPHA, () => json(200, { ...r3Sources([], []), registered: { availability: "UNAVAILABLE", entries: [], total: null, next_cursor: null, absence: { code: "VALIDATION_UNAVAILABLE", native_code: "RESEARCH_REGISTRY_UNAVAILABLE", message: "x" } } }));
    await waitFor(() => expect(line()?.textContent).toBe(`${ALPHA} · NOT_READ · VALIDATION_UNAVAILABLE · RESEARCH_REGISTRY_UNAVAILABLE`));
  });

  it("a refused read names the alpha too, and while the read is open the line says so", async () => {
    let answer: (response: Response) => void = () => undefined;
    serve(world(), (url) => (url.startsWith(`${API}/authoring/sources`) ? (undefined as unknown as Response) : undefined));
    const stubbed = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (url.startsWith(`${API}/authoring/sources`) ? new Promise<Response>((resolve) => (answer = resolve)) : stubbed(url, init)));
    open(aiNativeEntryPath("ai_native_next", { alpha: ALPHA }));
    await waitFor(() => expect(line()?.textContent).toBe(`${ALPHA} · reading the sources…`));
    await act(async () => {
      answer(json(403, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" }));
    });
    await waitFor(() => expect(line()?.textContent).toContain(`${ALPHA} · NOT_READ · `));
  });

  it("no entry alpha, no line: the cold picker is what it was", async () => {
    serve(world(), (url) => (url.startsWith(`${API}/authoring/sources`) ? json(200, r3Sources([], [version(OTHER, "av_other", "2.0.0")])) : undefined));
    open(aiNativeEntryPath("ai_native_next"));
    await waitFor(() => expect(document.querySelector("[data-pick-version='av_other']")).not.toBeNull());
    expect(line()).toBeNull();
    expect(document.querySelector("[data-pick-selected]")).toBeNull();
  });
});

describe("S12-P29E R4 · 05 says what the alpha lands on", () => {
  const world = (): World => ({ busy: false, hold: false, holds: [] });
  const RUNS = "/api/v1/quantbt/runs";
  const row = (run_id: string) => ({ run_id, status: "COMPLETED", source_kind: "RESEARCH_DURABLE", created_at_utc_ms: 1760000000000, display_label: null, binding: { alpha_id: ALPHA, alpha_name: ALPHA, alpha_version_id: "av_one", av: "1.0.0" }, instrument: null, mode: null, status_basis: { kind: "JOB" } });
  const page = (items: unknown[]) => ({ schema_version: "research.run-library.v1", items, page: { has_more: false, next_cursor: null } });
  const openRead = async (runs: (url: string) => Response) => {
    serve(world(), (url) => (url.startsWith(RUNS) ? runs(url) : undefined));
    open(aiNativeEntryPath("ai_native_read", { alpha: ALPHA, from: "research_compare", fromRef: ALPHA }));
    await waitFor(() => expect(document.querySelector("[data-choose-run]")).not.toBeNull());
  };

  it("the alpha is on the screen and the run list is the server's list of that alpha; nothing is pinned or written", async () => {
    await openRead(() => json(200, page([row("run_one")])));
    await waitFor(() => expect(document.querySelector("[data-run-row='run_one']")).not.toBeNull());
    expect(document.querySelector("[data-run-scope]")?.textContent).toBe(`alpha ${ALPHA} · not pinned`);
    expect(new URL(of(RUNS)[0].url, "http://x").searchParams.getAll("alpha")).toEqual([ALPHA]);
    expect(of(RUNS).every((call) => call.url.includes(`alpha=${ALPHA}`))).toBe(true);
    expect(document.body.textContent).toContain(`${ALPHA} · not pinned`);
    expect(document.body.textContent).toContain("Pin run · send a first message · a run is pinned to a session");
    expect(writes()).toEqual([]);
  });

  it("no run of that alpha is a typed absence, not the workspace's empty sentence", async () => {
    await openRead(() => json(200, page([])));
    await waitFor(() => expect(document.querySelector("[data-run-scope-empty]")?.textContent).toContain(`no run of ${ALPHA} is listed in workspace ${session().workspace_id}, the one AI Native read`));
    expect(document.body.textContent).not.toContain("The run library lists no run in this workspace.");
  });

  it("more runs than the card lists: the Run Library link keeps the alpha, as the Library's own filter", async () => {
    await openRead(() => json(200, { ...page(Array.from({ length: 21 }, (_, index) => row(`run_${index}`))) }));
    await waitFor(() => expect(document.querySelector("[data-run-library-link]")).not.toBeNull());
    expect(document.querySelector("[data-run-library-link]")?.getAttribute("href")).toBe(`/research/quantbt/runs?alpha=${ALPHA}`);
    expect(document.querySelector("[data-choose-run]")?.textContent).toContain("first 20 runs of this alpha");
  });

  it("an alpha the server refuses keeps the alpha on the card and says the refusal, never a blank", async () => {
    await openRead(() => json(400, { error: { code: "VALIDATION_FAILED", message: "bad alpha" }, request_id: "r2" }));
    await waitFor(() => expect(document.querySelector("[data-choose-run] [data-state-kind], [data-choose-run] [role='alert'], [data-choose-run] [role='status']")?.textContent ?? "").not.toBe(""));
    expect(document.querySelector("[data-run-scope]")?.textContent).toBe(`alpha ${ALPHA} · not pinned`);
    expect(document.querySelector("[data-run-row]")).toBeNull();
  });

  it("with no entry alpha the card is the workspace's list, as before", async () => {
    serve(world(), (url) => (url.startsWith(RUNS) ? json(200, page([row("run_one")])) : undefined));
    open(aiNativeEntryPath("ai_native_read"));
    await waitFor(() => expect(document.querySelector("[data-run-row='run_one']")).not.toBeNull());
    expect(document.querySelector("[data-run-scope]")).toBeNull();
    expect(of(RUNS)[0].url).not.toContain("alpha=");
  });
});
