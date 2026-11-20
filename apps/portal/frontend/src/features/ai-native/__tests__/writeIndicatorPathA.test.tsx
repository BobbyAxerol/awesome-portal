/**
 * S4-A1 · screen 02 Write indicator, Path A (source): the business states
 * `proposal`, `applied`, `example` as S4-B1/B2 server payloads — proposal
 * card and header CTA from one selector, Apply → preview running with the
 * last good layer → current, a late older preview never current, duplicate
 * Apply → one key and the replayed receipt, 409 head conflict keeps the
 * buffer, 409 base stale offers regenerate, Undo creates a restore
 * checkpoint, registered bytes read-only, cold-entry create, Update chart
 * reasons, Inputs / Plots / Console, and a colour change that keeps the
 * compute digest through the A3 scene.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatasetRouteMemory } from "../../../research/datasetClient";
import { AiNativeModule } from "../AiNativeModule";
import { changeSource, sourceReadOnly, sourceText } from "./sourceEditorTestUtils";
import type { AiNativeEvent, AiNativeDraftRevision, AiNativePreview } from "../api/types";
import { applyPresentation, buildScene } from "../chart/scene";
import { belongsToScope } from "../api/queryKeys";
import { findAffordance } from "../api/actionDispatcher"; // S12-P4A
import { draftKeys, liveChanges, pathAView, previewFacts, previewLiveSubjects, reconcilePreviews, APPLY_REASON_APPLIED, APPLY_REASON_NONE, APPLY_REASON_RESTORED, STALE_TEXT } from "../state/drafts";
import { fitPaneHeights, plotRoomOf, PANE_GAP_PX, PANE_HEAD_PX } from "../chart/fit";
import type { LiveSubject } from "../state/drafts";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useLocation } from "react-router-dom";
import { AI_NATIVE_REFINE, refinePath } from "../routes";
import {
  AGENT_TRN,
  analysisList,
  DFT,
  DR,
  draftDoc,
  draftRevision,
  ev,
  exposurePage,
  json,
  listPage,
  MKT,
  pathAFixture,
  previewDoc,
  previewList,
  PP,
  proposalCard,
  PV,
  revisionHeader,
  S4_PAYLOAD_DIGEST,
  S4_SOURCE_BASE,
  S4_SOURCE_CANDIDATE,
  session,
  SID,
  writeReceipt,
  type PathAFixture,
  type PathAView,
  holdSnapshotReads,
  turnReceipt,
} from "./fixtures";
import { SEND_WAIT_REASON } from "../state/ConversationStore";
import { contractDoc, rangeParameter, s4Parameters } from "./s11B1Fixtures"; // S11-B1

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

const API = "/api/v1/quantbt/ai-native";
const WRITE = `/research/quantbt/ai-native/write/${SID}`;
const CATALOG = { schema_version: "research.dataset-catalog.v1", coverage_rule: "month partitions", datasets: [] };

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

function proposalEvent(sequence = 2): AiNativeEvent {
  return {
    ...ev(
      "tool.call.completed",
      { tool_call_id: "tc_propose_2", name: "draft.propose_change", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: `${PP} proposed`, card: proposalCard() },
      sequence,
    ),
    turn_id: AGENT_TRN,
  } as AiNativeEvent;
}

type Override = (url: string, method: string, body: unknown, state: PathAFixture) => Response | undefined;

/** A mutable server: writes move the state the next reads see. */
function serve(state: PathAFixture, extra?: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const answer = extra?.(url, method, body, state);
      if (answer) return answer;
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      const revision = state.revisions.find((item) => url === `${API}/drafts/${DFT}/revisions/${item.revision_id}`);
      if (revision && method === "GET") return json(200, revision, { ETag: `"rev-${revision.revision_id}"` });
      if (url === `${API}/drafts/${DFT}` && method === "GET") return json(200, state.draft, { ETag: state.draft.etag });
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return json(200, state.list, { ETag: state.list.etag });
      if (url.startsWith(`${API}/proposals/${PP}`) && method === "GET") return state.proposal ? json(200, state.proposal) : json(404, { error: { code: "PROPOSAL_NOT_READABLE", message: "x" }, request_id: "r" });
      const preview = state.previews.find((item) => url.startsWith(`${API}/previews/${item.preview_id}`));
      if (preview && method === "GET") return json(200, preview, { ETag: preview.etag });
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, state.bars, { ETag: state.bars.etag });
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, state.binding);
      if (url.startsWith(`${API}/analyses?`)) return json(200, analysisList([]));
      if (url.includes("/exposures")) return json(200, exposurePage([]));
      if (url.includes("/snapshot")) return json(200, state.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(state.activity));
      if (url.includes("/context") && method === "PATCH") {
        return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 2, manifest: state.snapshot.context.manifest, pinned_refs: [] });
      }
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

function stateOf(view: PathAView): PathAFixture {
  const state = pathAFixture(view);
  state.activity = [...state.activity, proposalEvent()];
  return state;
}

async function open(state: PathAFixture, extra?: Override) {
  serve(state, extra);
  const utils = renderAt(WRITE);
  await waitFor(() => expect(document.querySelector("[data-chart-scene]")).not.toBeNull());
  return utils;
}

async function proposalCardEl(): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-proposal-card="${PP}"] [data-proposal-chip]`)).not.toBeNull());
  return document.querySelector(`[data-proposal-card="${PP}"]`) as HTMLElement;
}

function rowOf(scope: HTMLElement, key: string): string {
  const row = within(scope).getByText(key, { selector: ".k" }).parentElement as HTMLElement;
  return (row.querySelector(".v") as HTMLElement).textContent ?? "";
}

function posts(fragment: string): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.includes(fragment));
}

function headerCta(): HTMLElement {
  return document.querySelector("[data-header-cta]") as HTMLElement;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetDatasetRouteMemory();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/* ------------------------------------------------------------ selectors */

describe("Path A selector (RV45-01)", () => {
  it("derives CTA, dock status and Update chart from the axes and reads", () => {
    const proposal = pathAFixture("proposal");
    const docs = new Map(proposal.previews.map((item) => [item.preview_id, item]));
    const view = pathAView({
      axes: proposal.snapshot.axes,
      mode: "BUILD",
      draft: proposal.draft,
      proposal: proposal.proposal,
      previews: previewFacts(proposal.list),
      previewDocs: docs,
      interactionPending: false,
      applying: false,
      // S12-P4A: the fixture's published rows (an absent affordance is disabled, never enabled; s12P4a02 covers the absent case)
      applyAffordance: findAffordance(proposal.snapshot.available_actions, "proposal.apply"),
      previewAffordance: findAffordance(proposal.snapshot.available_actions, "preview.request"),
      marketPinned: true,
    });
    expect(view.apply).toEqual({ enabled: true, reason: null, title: `proposal.apply · ${PP} on base ${DR(1)} · one checkpoint for source and plot refs · not registered` });
    expect(view.dockStatus).toBe(`${PP} · base ${DR(1)} · proposed`);
    expect(view.update.enabled).toBe(false);
    expect(view.update.title).toBe(`chart already shows ${PV(1)} · Apply change writes the source`);
    const pending = pathAView({ ...{ axes: proposal.snapshot.axes, mode: "ASK", draft: proposal.draft, proposal: proposal.proposal, previews: previewFacts(null), previewDocs: new Map(), applying: false, applyAffordance: null, previewAffordance: null, marketPinned: true }, interactionPending: true });
    expect(pending.apply.reason).toBe("answer pending");
    expect(pending.update.title).toBe("Ask never edits · switch to Build");
    const none = pathAView({ axes: null, mode: "BUILD", draft: null, proposal: null, previews: previewFacts(null), previewDocs: new Map(), interactionPending: false, applying: false, applyAffordance: null, previewAffordance: null, marketPinned: false });
    expect(none.apply.reason).toBe(APPLY_REASON_NONE);
    expect(none.update.title).toBe("no source · nothing bound to redraw");
    expect(none.dockStatus).toBe("source UNBOUND · no draft");
  });

  it("never makes a late older preview current and names the dropped response", () => {
    const pv2 = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "SUPERSEDED", current: false });
    const pv3 = previewDoc(3, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
    const facts = previewFacts(previewList([pv2, pv3], PV(3), null));
    expect(facts.lastGoodId).toBe(PV(3));
    expect(facts.droppedIds).toEqual([PV(2)]);
  });

  it("scopes every Path A key by actor and workspace", () => {
    for (const key of [draftKeys.draft("u1", "ws", DFT), draftKeys.revision("u1", "ws", DFT, DR(1)), draftKeys.proposal("u1", "ws", PP), draftKeys.previews("u1", "ws", DFT), draftKeys.preview("u1", "ws", PV(1)), draftKeys.sources("u1", "ws")]) {
      expect(belongsToScope(key, "u1", "ws")).toBe(true);
      expect(belongsToScope(key, "u2", "ws")).toBe(false);
    }
  });
});

/* ------------------------------------------------------------ the views */

describe("02 proposal (PROPOSED on dr_1, preview of the proposal digest)", () => {
  it("draws the Source change card, the header CTA, the identity and the proposal preview layer", async () => {
    await open(stateOf("proposal"));
    const card = await proposalCardEl();
    expect(within(card).getByText("Source change")).toBeTruthy();
    expect(within(card).getByText("PROPOSED")).toBeTruthy();
    expect(rowOf(card, "proposal")).toBe(`${PP} · base ${DR(1)} · payload sha256:5e1f…`);
    expect(within(card).getByText(`${PP} · base ${DR(1)} · payload sha256:5e1f…`).getAttribute("title")).toBe(`proposal id and payload digest · applies only while ${DR(1)} is the head (CAS)`);
    expect(rowOf(card, "adds")).toBe("vol_len · int_range 24–80 step 2");
    expect(rowOf(card, "keeps")).toBe("SMA logic · notional 1000 · close[:-1]");
    expect(rowOf(card, "gates")).toBe("not run · Check in 03");
    expect(within(card).queryByText("checkpoint", { selector: ".k" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Reject" }).getAttribute("title")).toBe(`keeps ${DR(1)} unchanged`);
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    expect(apply.getAttribute("title")).toBe(`proposal.apply · ${PP} on base ${DR(1)} · one checkpoint for source and plot refs · not registered`);
    await waitFor(() => expect(document.querySelector("[data-legend-receipt]")?.textContent).toBe(`${PV(1)} · proposal digest`));
    expect(screen.getByText(`${PP} · base ${DR(1)} · proposed`)).toBeTruthy();
    expect(document.querySelector(".an-identity-rest")?.textContent).toContain(`· ${DR(1)} · version not read · workspace draft · ${PP} · fixture-600 · seed 20261008 · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · example pins · not tuned`);
    expect(screen.getAllByText("Preview — not a QuantBT result").length).toBeGreaterThan(0);
    /* WARMUP points are absences: the inspector never prints 0 for them. */
    expect(document.body.textContent).not.toMatch(/DRAFT\b/);
  });

  it("Review diff shows the LCS hunks in Source", async () => {
    await open(stateOf("proposal"));
    const card = await proposalCardEl();
    await waitFor(() => expect(within(card).getByRole("button", { name: "Review diff" })).toBeTruthy());
    fireEvent.click(within(card).getByRole("button", { name: "Review diff" }));
    const region = await screen.findByRole("region", { name: "Source diff" });
    expect(within(region).getByText("+2 −1 lines")).toBeTruthy();
    expect(within(region).getByText(`${DR(1)} → ${PP}`)).toBeTruthy();
  });

  it("Review diff and Review changes bring the Source tab into view from another dock tab (QF-02-03)", async () => {
    await open(stateOf("proposal"));
    const card = await proposalCardEl();
    await waitFor(() => expect(within(card).getByRole("button", { name: "Review diff" })).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: "Inputs" }));
    expect(screen.queryByRole("region", { name: "Source diff" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Review diff" }));
    await screen.findByRole("region", { name: "Source diff" });
    expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Back to source" }));
    fireEvent.click(screen.getByRole("tab", { name: "Inputs" }));
    fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
    await screen.findByRole("region", { name: "Source diff" });
    expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true");
  });

  it("Apply → preview running with the last good layer kept → current; dr_2 only from the apply receipt", async () => {
    const state = stateOf("proposal");
    const dr2 = draftRevision({ revision_id: DR(2), seq: 2, kind: "APPLY", parent_revision_id: DR(1), proposal_id: PP, author: "AGENT_PROPOSAL" }, S4_SOURCE_CANDIDATE);
    const { source_text: _s, plot_binding: _b, ...dr2Head } = dr2;
    let pv2: AiNativePreview = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "RUNNING", current: false });
    await open(state, (url, method, body, s) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        s.revisions = [...s.revisions, dr2];
        s.draft = draftDoc(dr2Head);
        s.proposal = { ...(s.proposal as NonNullable<typeof s.proposal>), state: "ACCEPTED", resulting_revision_id: DR(2) };
        s.snapshot = { ...s.snapshot, snapshot_revision: 5, axes: { ...s.snapshot.axes, proposal: { proposal_id: PP, state: "ACCEPTED" }, draft: { ...s.snapshot.axes.draft!, head_revision_id: DR(2), head_seq: 2 } } };
        return json(201, writeReceipt(dr2Head, { proposal_id: PP }));
      }
      if (method === "POST" && url === `${API}/previews`) {
        expect((body as { target: unknown }).target).toEqual({ kind: "WORKSPACE_REVISION", revision_id: DR(2) });
        const pv1 = { ...s.previews[0], current: false };
        s.previews = [pv1, pv2];
        s.list = previewList([pv1, pv2], null, PV(2));
        return json(202, pv2);
      }
      return undefined;
    });
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    /* Before the receipt there is no dr_2 anywhere. */
    expect(document.body.textContent).not.toContain(DR(2));
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(posts("/apply").length).toBe(1));
    expect(posts("/apply")[0].body).toMatchObject({ expected_head_revision_id: DR(1), payload_digest: S4_PAYLOAD_DIGEST });
    const card = await proposalCardEl();
    /* The version comes from the contract the loader read on these exact bytes (pv_1 ran on the candidate = dr_2 bytes). */
    await waitFor(() => expect(rowOf(card, "checkpoint")).toBe(`${DR(2)} · 1.1.0 · from the apply receipt`));
    await waitFor(() => expect(within(headerCta()).getByText(APPLY_REASON_APPLIED)).toBeTruthy());
    /* Spec 02 §3 step 6: a preview on the accepted revision, the chart keeps pv_1. */
    await waitFor(() => expect(document.querySelector("[data-legend-receipt]")?.textContent).toBe(`${PV(2)} running · showing ${PV(1)}`));
    expect(document.querySelector('[data-legend-badge="RUNNING_LAST_GOOD"]')?.textContent).toBe("running · last good kept");
    fireEvent.click(screen.getByRole("tab", { name: "Console" }));
    expect(screen.getByText(`preview · ${PV(2)} · ${DR(2)} · running · last good ${PV(1)} kept`)).toBeTruthy();
    /* The worker finishes: pv_2 becomes current (the list says so, not the browser). */
    pv2 = { ...pv2, ...previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }) };
    state.previews = [state.previews[0], pv2];
    state.list = previewList(state.previews, PV(2), null);
    await waitFor(() => expect(document.querySelector("[data-legend-receipt]")?.textContent).toBe(`${PV(2)} · ${DR(2)} · current`), { timeout: 6000 });
  }, 12000);

  it("a duplicate Apply click sends one request; a retry after a dropped connection reuses the key and shows the replayed receipt", async () => {
    const state = stateOf("proposal");
    const dr2 = revisionHeader({ revision_id: DR(2), seq: 2, kind: "APPLY", parent_revision_id: DR(1), proposal_id: PP }, S4_SOURCE_CANDIDATE);
    let attempt = 0;
    await open(state, (url, method) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        attempt += 1;
        if (attempt === 1) throw new TypeError("network down");
        return json(200, writeReceipt(dr2, { proposal_id: PP, replayed: true }));
      }
      if (method === "POST" && url === `${API}/previews`) return json(503, { error: { code: "ANALYSIS_RESOURCE_UNAVAILABLE", message: "x" }, request_id: "r" });
      return undefined;
    });
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
      fireEvent.click(apply);
    });
    await waitFor(() => expect(posts("/apply").length).toBe(1));
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(posts("/apply").length).toBe(2));
    const keys = posts("/apply").map((call) => (call.body as { idempotency_key: string }).idempotency_key);
    expect(keys[0]).toBe(keys[1]);
    const card = await proposalCardEl();
    await waitFor(() => expect(within(card).getByText(`${DR(2)} · version not read · from the apply receipt`).getAttribute("title")).toBe("apply receipt · replayed · the same checkpoint as the first click"));
  });

  it("409 PROPOSAL_BASE_STALE says re-check required and offers regenerate, never a force", async () => {
    await open(stateOf("proposal"), (url, method) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        return json(409, { error: { code: "PROPOSAL_BASE_STALE", message: "x" }, request_id: "r", details: { current_head_revision_id: DR(3), proposal_base_revision_id: DR(1) } });
      }
      if (method === "POST" && url.endsWith("/messages")) return json(202, { schema_version: "ai_native.turn_receipt.v1" });
      return undefined;
    });
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(within(headerCta()).getByText(STALE_TEXT)).toBeTruthy());
    const card = await proposalCardEl();
    expect(within(card).getByText("STALE")).toBeTruthy();
    expect(rowOf(card, "state")).toBe(STALE_TEXT);
    expect(within(card).queryByRole("button", { name: "Apply change" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Regenerate on the head" })).toBeTruthy();
    expect(posts("/apply").length).toBe(1);
  });

  it("Regenerate on the head asks for authoring help, whichever screen's Send the composer would carry (an analysis task offers no draft tool)", async () => {
    const state = stateOf("proposal");
    state.snapshot = { ...state.snapshot, available_actions: [...state.snapshot.available_actions, { ...findAffordance(state.snapshot.available_actions, "conversation.send")!, action_id: "authoring.request" as never, enabled: true }, { ...findAffordance(state.snapshot.available_actions, "conversation.send")!, action_id: "analysis.request" as never, enabled: true }] };
    await open(state, (url, method) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        return json(409, { error: { code: "PROPOSAL_BASE_STALE", message: "x" }, request_id: "r", details: { current_head_revision_id: DR(3), proposal_base_revision_id: DR(1) } });
      }
      if (method === "POST" && url.endsWith("/messages")) return json(202, {
  schema_version: "ai_native.turn_receipt.v1",
  replayed: false,
  turn: { turn_id: "trn_cccccccccccccccccccc", task_id: "tsk_regenerate", session_id: SID, role: "USER", client_message_id: "cm-p4a-00001", text: "x", context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", status: "COMPLETED", created_at_utc_ms: 1760000000000, completed_at_utc_ms: 1760000000000 },
  task: { task_id: "tsk_regenerate", session_id: SID, kind: "CHAT", state: "RUNNING", state_reason: null, binding: { context_revision: 1, context_manifest_id: "ctx_aaaaaaaaaaaaaaaaaaaa", mode: "ASK", pinned_refs: [] }, created_at_utc_ms: 1, updated_at_utc_ms: 1, stopped_at_utc_ms: null },
  attempt: { attempt_id: "att_cccccccccccccccccccc", turn_id: "trn_cccccccccccccccccccc", ordinal: 1, bridge_version: null, status: "PENDING", terminal_reason: null, prefix_fingerprint: null, started_at_utc_ms: null, ended_at_utc_ms: null },
});
      return undefined;
    });
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    const card = await proposalCardEl();
    await act(async () => {
      fireEvent.click(await within(card).findByRole("button", { name: "Regenerate on the head" }));
    });
    await waitFor(() => expect(posts("/messages").length).toBe(1));
    expect((posts("/messages")[0]!.body as { action_id?: string }).action_id).toBe("authoring.request");
  });

  it("S12-P29: Regenerate on the head waits while a send is being read, with the reason on the card", async () => {
    await open(stateOf("proposal"), (url, method) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        return json(409, { error: { code: "PROPOSAL_BASE_STALE", message: "x" }, request_id: "r", details: { current_head_revision_id: DR(3), proposal_base_revision_id: DR(1) } });
      }
      if (method === "POST" && url.endsWith("/messages")) return json(202, turnReceipt());
      return undefined;
    });
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    const card = await proposalCardEl();
    const regenerate = () => within(card).getByRole("button", { name: "Regenerate on the head" }) as HTMLButtonElement;
    await waitFor(() => expect(regenerate().disabled).toBe(false));
    const release = holdSnapshotReads();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "a question" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await waitFor(() => expect(posts("/messages").length).toBe(1));
    await waitFor(() => expect(regenerate().disabled).toBe(true));
    expect(card.textContent).toContain(SEND_WAIT_REASON);
    await act(async () => {
      release();
    });
    await waitFor(() => expect(regenerate().disabled).toBe(false));
    expect(posts("/messages").length).toBe(1);
  });

  it("a CAS conflict on Save keeps the buffer and names the current head", async () => {
    await open(stateOf("proposal"), (url, method) => {
      if (method === "POST" && url === `${API}/drafts/${DFT}/revisions`) {
        return json(409, { error: { code: "DRAFT_HEAD_CONFLICT", message: "x" }, request_id: "r", details: { current_head_revision_id: DR(9), current_head_seq: 9, current_head_digest: `sha256:${"cd".repeat(32)}` } });
      }
      return undefined;
    });
    const editor = await screen.findByRole("textbox", { name: "Source" });
    expect(sourceText(editor)).toBe(S4_SOURCE_BASE);
    const edited = `${S4_SOURCE_BASE}# local edit\n`;
    changeSource(editor, edited);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await waitFor(() => expect(posts(`/drafts/${DFT}/revisions`).length).toBe(1));
    expect(posts(`/drafts/${DFT}/revisions`)[0].body).toMatchObject({ expected_head_revision_id: DR(1), source_text: edited });
    await waitFor(() => expect(document.querySelector("[data-head-conflict]")?.textContent).toContain(`head moved · current ${DR(9)} · seq 9 · sha256:cdcdcdcd…`));
    expect(sourceText(screen.getByRole("textbox", { name: "Source" }))).toBe(edited);
  });
});

describe("02 applied (dr_2 head, pv_2 current)", () => {
  it("shows the checkpoint, the applied CTA reason, the current layer and Undo", async () => {
    await open(stateOf("applied"));
    const card = await proposalCardEl();
    expect(within(card).getByText("APPLIED")).toBeTruthy();
    await waitFor(() => expect(rowOf(card, "checkpoint")).toBe(`${DR(2)} · 1.1.0 · from the apply receipt`));
    expect(within(headerCta()).getByText(APPLY_REASON_APPLIED)).toBeTruthy();
    await waitFor(() => expect(document.querySelector("[data-legend-receipt]")?.textContent).toBe(`${PV(2)} · ${DR(2)} · current`));
    expect(screen.getByText(`${DR(1)} → ${DR(2)} · applied`)).toBeTruthy();
    expect(within(card).getByRole("button", { name: `Undo to ${DR(1)}` }).getAttribute("title")).toBe(`draft.restore · new checkpoint with the ${DR(1)} bytes · runs and receipts are never deleted`);
    expect(screen.getByText("Next: check the candidate → 03 Refine")).toBeTruthy();
  });

  it("Undo creates a restore checkpoint; nothing is deleted", async () => {
    const state = stateOf("applied");
    const dr5 = draftRevision({ revision_id: DR(5), seq: 3, kind: "RESTORE", parent_revision_id: DR(2), restored_from_revision_id: DR(1) }, S4_SOURCE_BASE);
    const { source_text: _s, plot_binding: _b, ...dr5Head } = dr5;
    await open(state, (url, method, _body, s) => {
      if (method === "POST" && url === `${API}/drafts/${DFT}/restore`) {
        s.revisions = [...s.revisions, dr5];
        s.draft = draftDoc(dr5Head);
        s.snapshot = { ...s.snapshot, snapshot_revision: 6, axes: { ...s.snapshot.axes, draft: { ...s.snapshot.axes.draft!, head_revision_id: DR(5), head_seq: 3 } } };
        return json(201, writeReceipt(dr5Head));
      }
      if (method === "POST" && url === `${API}/previews`) {
        /* S4-A1 F-05a #6c: the restored head is previewed like after Apply; same bytes as dr_1 → the server reuses. */
        const reused = previewDoc(6, { kind: "WORKSPACE_REVISION", revision: 5, text: S4_SOURCE_BASE }, { reused_from_preview_id: PV(4), analysis_id: null, attempt_id: null });
        s.previews = [...s.previews.map((item) => ({ ...item, current: false })), reused];
        s.list = previewList(s.previews, PV(6), null);
        return json(200, reused);
      }
      return undefined;
    });
    const card = await proposalCardEl();
    const undo = await within(card).findByRole("button", { name: `Undo to ${DR(1)}` });
    await act(async () => {
      fireEvent.click(undo);
    });
    await waitFor(() => expect(posts("/restore").length).toBe(1));
    expect(posts("/restore")[0].body).toMatchObject({ restore_revision_id: DR(1), expected_head_revision_id: DR(2) });
    await waitFor(() => expect(within(card).getByText(`restored · ${DR(5)}`)).toBeTruthy());
    await waitFor(() => expect(within(headerCta()).getByText(APPLY_REASON_RESTORED)).toBeTruthy());
    await waitFor(() => expect(rowOf(card, "checkpoint")).toBe(`${DR(2)} · then restore ${DR(5)}`));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await waitFor(() => expect(posts(`${API}/previews`).length).toBe(1));
    expect(posts(`${API}/previews`)[0].body).toMatchObject({ target: { kind: "WORKSPACE_REVISION", revision_id: DR(5) } });
    await waitFor(() => expect(document.querySelector("[data-legend-receipt]")?.textContent).toBe(`${DR(5)} · preview reused`));
    expect(document.querySelector('[data-legend-badge="STALE"]')).toBeNull();
  });

  it("Inputs from parameter_space with example pins, Plots with the binding and the BR-51 helper row, Console rows", async () => {
    await open(stateOf("applied"));
    await proposalCardEl();
    fireEvent.click(screen.getByRole("tab", { name: "Inputs" }));
    await waitFor(() => expect(screen.getByText("Inputs · from parameter_space")).toBeTruthy());
    expect(screen.getByText("example pins · not tuned")).toBeTruthy();
    const table = document.querySelector("[data-inputs-table]") as HTMLElement;
    expect([...table.querySelectorAll("tbody tr")].map((row) => row.textContent)).toEqual(["fastint_range5–20 step 112", "slowint_range24–80 step 248", "gatefloat_range0.002–0.02 step 0.0020.006", "notionalfixedvalue 10001000"]);
    fireEvent.click(screen.getByRole("tab", { name: "Plots" }));
    expect(screen.getByText("binding is workspace metadata · source file unchanged")).toBeTruthy();
    expect(document.querySelector("[data-binding-row]")?.textContent).toBe(`target · pane 2 · entrypoint · signal_notional · notional · BAR_CLOSE · SAME_BAR · step · bound · ${DR(2)}`);
    expect(document.querySelector("[data-helper-row]")?.textContent).toBe("helper plots · NOT_COMPUTED · helper plots need a reviewed helper binding (BR-51)");
    fireEvent.click(screen.getByRole("tab", { name: "Console" }));
    expect(screen.getByText(`preview · ${PV(2)} · ${DR(2)} · fixture 21 bars · ok`)).toBeTruthy();
    expect(screen.getByText("parse · NOT_RUN · Check runs on 03")).toBeTruthy();
    expect(screen.getByText("gates · NOT_RUN")).toBeTruthy();
  });

  it("names a dropped late response on the winner and never shows it current", async () => {
    const state = stateOf("applied");
    const pv2 = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "SUPERSEDED", current: false });
    const pv3 = previewDoc(3, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
    state.previews = [state.previews[0], pv2, pv3];
    state.list = previewList(state.previews, PV(3), null);
    state.snapshot = { ...state.snapshot, axes: { ...state.snapshot.axes, preview: { current_preview_id: PV(3), running_preview_id: null, state: "SUCCEEDED" } } };
    await open(state);
    await waitFor(() => expect(document.querySelector("[data-legend-receipt]")?.textContent).toBe(`${PV(3)} · ${DR(2)} · current`));
    fireEvent.click(screen.getByRole("tab", { name: "Console" }));
    expect(screen.getByText(`preview · ${PV(3)} · ${DR(2)} · fixture 21 bars · ok · ${PV(2)} response dropped`)).toBeTruthy();
    expect(screen.queryByText(`${PV(2)} · ${DR(2)} · current`)).toBeNull();
  });

  it("Update chart says what the chart already shows (title kept, chart-shell chrome)", async () => {
    await open(stateOf("applied"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Update chart" }).getAttribute("title")).toBe(`chart already shows ${DR(2)}`));
    expect((screen.getByRole("button", { name: "Update chart" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("02 example (card Apply = the header mutation)", () => {
  it("the card's Apply change posts the same request as the header CTA", async () => {
    await open(stateOf("example"), (url, method) => (method === "POST" && url === `${API}/proposals/${PP}/apply` ? json(409, { error: { code: "PROPOSAL_NOT_OPEN", message: "x" }, request_id: "r" }) : undefined));
    const card = await proposalCardEl();
    const cardApply = within(card).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    expect(cardApply.getAttribute("title")).toBe(`proposal.apply · ${PP} on base ${DR(1)} · checkpoint kept for undo`);
    await waitFor(() => expect(cardApply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(cardApply);
    });
    await waitFor(() => expect(posts("/apply").length).toBe(1));
    expect(posts("/apply")[0].body).toMatchObject({ expected_head_revision_id: DR(1), payload_digest: S4_PAYLOAD_DIGEST });
  });
});

describe("02 registered head and cold entry", () => {
  it("opens registered bytes read-only with the banner; edits branch into a child draft", async () => {
    const state = stateOf("applied");
    state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: "av_sma-regime-example_1.1.0", registration_id: null } };
    state.snapshot = { ...state.snapshot, axes: { ...state.snapshot.axes, draft: { ...state.snapshot.axes.draft!, registration: { state: "DRAFT", alpha_version_id: "av_sma-regime-example_1.1.0" } } } };
    await open(state, (url, method) => (method === "POST" && url === `${API}/drafts` ? json(201, draftDoc(revisionHeader(), { draft_id: `dft_${"b".repeat(20)}` })) : undefined));
    await waitFor(() => expect(screen.getByText(/read-only · registered bytes · edits open a child draft/)).toBeTruthy());
    expect(sourceReadOnly(screen.getByRole("textbox", { name: "Source" }))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Branch to edit" }));
    });
    await waitFor(() => expect(posts(`${API}/drafts`).filter((call) => call.url === `${API}/drafts`).length).toBe(1));
    expect(posts(`${API}/drafts`)[0].body).toMatchObject({ origin: { kind: "PARENT_REVISION", parent_revision_id: DR(2) }, session_id: SID });
  });

  it("Branch to edit moves a pinned parent's session onto the child: the child takes the DRAFT pin (QF-02-33)", async () => {
    const child = `dft_${"b".repeat(20)}`;
    const state = stateOf("applied");
    state.draft = { ...state.draft, registration: { state: "DRAFT", alpha_version_id: "av_sma-regime-example_1.1.0", registration_id: null } };
    state.snapshot = { ...state.snapshot, context: { ...state.snapshot.context, pinned_refs: [...state.snapshot.context.pinned_refs.filter((pin) => pin.ref_kind !== "DRAFT"), { ref_kind: "DRAFT", ref: DFT }] },
      axes: { ...state.snapshot.axes, draft: { ...state.snapshot.axes.draft!, registration: { state: "DRAFT", alpha_version_id: "av_sma-regime-example_1.1.0" } } } };
    await open(state, (url, method) => (method === "POST" && url === `${API}/drafts` ? json(201, draftDoc(revisionHeader(), { draft_id: child })) : undefined));
    await waitFor(() => expect(screen.getByRole("button", { name: "Branch to edit" })).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Branch to edit" }));
    });
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH" && call.url.includes("/context")).length).toBe(1));
    expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ pin: [{ ref_kind: "DRAFT", ref: child }], unpin: [{ ref_kind: "DRAFT", ref: DFT }] });
  });

  it("Blank study and Start from template create a workspace draft through drafts.create", async () => {
    const state = stateOf("proposal");
    state.snapshot = { ...state.snapshot, axes: { ...state.snapshot.axes, draft: undefined, proposal: null, preview: undefined } };
    state.activity = state.activity.slice(0, 1);
    await open(state, (url, method) => (method === "POST" && url === `${API}/drafts` ? json(201, draftDoc(revisionHeader({ byte_length: 0, line_count: 0, source_digest: `sha256:${"e3b0".repeat(16)}` }, ""))) : undefined));
    const cold = await waitFor(() => {
      const element = document.querySelector("[data-cold-entry]");
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    await act(async () => {
      fireEvent.click(within(cold).getByRole("button", { name: "Start from template" }));
    });
    await waitFor(() => expect(posts(`${API}/drafts`).length).toBe(1));
    expect(posts(`${API}/drafts`)[0].body).toMatchObject({ origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.1.0" /* A3-C (F10a) */ }, session_id: SID });
    expect(typeof (posts(`${API}/drafts`)[0].body as { idempotency_key: string }).idempotency_key).toBe("string");
  });

  // S12-A3I (owner's A→Z demo 2026-11-03): with no DRAFT pinned the new draft was never pinned, so the agent read no draft.
  it("A3I: a draft created with no DRAFT pinned is pinned as the session's draft (context.update), nothing unpinned", async () => {
    const state = stateOf("proposal");
    state.snapshot = { ...state.snapshot, context: { ...state.snapshot.context, pinned_refs: state.snapshot.context.pinned_refs.filter((pin) => pin.ref_kind !== "DRAFT") },
      axes: { ...state.snapshot.axes, draft: undefined, proposal: null, preview: undefined } };
    state.activity = state.activity.slice(0, 1);
    await open(state, (url, method) => (method === "POST" && url === `${API}/drafts` ? json(201, draftDoc(revisionHeader())) : undefined));
    const cold = await waitFor(() => {
      const element = document.querySelector("[data-cold-entry]");
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    await act(async () => {
      fireEvent.click(within(cold).getByRole("button", { name: "Blank study" }));
    });
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH" && call.url.includes("/context")).length).toBe(1));
    const patch = calls.find((call) => call.method === "PATCH")?.body as { pin?: unknown; unpin?: unknown };
    expect(patch.pin).toEqual([{ ref_kind: "DRAFT", ref: DFT }]);
    expect(patch.unpin).toBeUndefined();
  });
});

describe("A3 scene through Path A", () => {
  it("a colour change keeps every compute digest; only the scene revision moves (02-A20)", () => {
    const state = pathAFixture("applied");
    const scene = buildScene({
      market: { page: state.bars, snapshot: { ref: state.binding.snapshot.ref, digest: state.binding.snapshot.digest } },
      previews: [{ preview: state.previews[1], running_preview_id: null }],
      binding: (state.revisions[1] as AiNativeDraftRevision).plot_binding,
    });
    const target = scene.layers.find((layer) => layer.kind === "TARGET_PREVIEW");
    expect(target).toBeDefined();
    const restroked = applyPresentation(scene, { op: "SET_STROKE", layer_id: target!.layer_id, stroke: "DOTTED" });
    expect(restroked.scene_revision).toBe(scene.scene_revision + 1);
    expect(restroked.layers.map((layer) => layer.input_digest)).toEqual(scene.layers.map((layer) => layer.input_digest));
    /* WARMUP points stay null, never 0. */
    expect(target!.points?.slice(0, 4).every((point) => point.value === null && point.state === "WARMUP")).toBe(true);
    expect(target!.label).toBe("signal_notional — target preview");
  });
});

/* ------------------------------------------------------------ S4-A1 F-05a (PV8) */

function RefineProbe() {
  const location = useLocation();
  return <div data-testid="refine-probe">{`${location.pathname} ${JSON.stringify(location.state)}`}</div>;
}

describe("F-05a #1 · list vs document transition (never STALE for the head's own preview)", () => {
  it("reconciles: the list says current while the cached document is RUNNING → running, last drawn kept, refetch now", () => {
    const pv1 = previewDoc(1, { kind: "PROPOSAL" }, { current: false });
    const running = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "RUNNING", current: false });
    const raw = previewFacts(previewList([pv1, { ...running, status: "SUCCEEDED" }], PV(2), null));
    const step = reconcilePreviews(raw, new Map([[pv1.preview_id, pv1], [running.preview_id, running]]), PV(1));
    expect(step).toEqual({ facts: { ...raw, runningId: PV(2), lastGoodId: PV(1) }, shownId: PV(1), refetchId: PV(2) });
    const done = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
    expect(reconcilePreviews(raw, new Map([[pv1.preview_id, pv1], [done.preview_id, done]]), PV(1))).toEqual({ facts: { ...raw, lastGoodId: PV(2) }, shownId: PV(2), refetchId: null });
  });

  it("120 ms sequence after Apply: RUNNING → list current while the document is still RUNNING → current; no STALE badge at any time", async () => {
    const state = stateOf("proposal");
    const dr2 = draftRevision({ revision_id: DR(2), seq: 2, kind: "APPLY", parent_revision_id: DR(1), proposal_id: PP, author: "AGENT_PROPOSAL" }, S4_SOURCE_CANDIDATE);
    const { source_text: _s, plot_binding: _b, ...dr2Head } = dr2;
    const runningDoc = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "RUNNING", current: false });
    const doneDoc = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
    let doneAt = Number.POSITIVE_INFINITY;
    const staleSeen: string[] = [];
    const observer = new MutationObserver(() => {
      const badge = document.querySelector('[data-legend-badge="STALE"], [data-pane-badge="stale"]');
      if (badge) staleSeen.push(badge.textContent ?? "");
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    await open(state, (url, method, _body, s) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        s.revisions = [...s.revisions, dr2];
        s.draft = draftDoc(dr2Head);
        s.proposal = { ...(s.proposal as NonNullable<typeof s.proposal>), state: "ACCEPTED", resulting_revision_id: DR(2) };
        s.snapshot = { ...s.snapshot, snapshot_revision: 5, axes: { ...s.snapshot.axes, proposal: { proposal_id: PP, state: "ACCEPTED" }, draft: { ...s.snapshot.axes.draft!, head_revision_id: DR(2), head_seq: 2 } } };
        return json(201, writeReceipt(dr2Head, { proposal_id: PP }));
      }
      if (method === "POST" && url === `${API}/previews`) {
        /* The worker finishes 120 ms later; the list says current at once, the document lags behind. */
        doneAt = Date.now() + 120;
        const pv1 = { ...s.previews[0], current: false };
        s.previews = [pv1, doneDoc];
        s.list = previewList(s.previews, PV(2), null);
        return json(202, runningDoc);
      }
      if (method === "GET" && url.startsWith(`${API}/previews/${PV(2)}`)) {
        const doc = Date.now() < doneAt ? runningDoc : doneDoc;
        return json(200, doc, { ETag: doc.etag });
      }
      return undefined;
    });
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(document.querySelector("[data-legend-receipt]")?.textContent).toBe(`${PV(2)} · ${DR(2)} · current`), { timeout: 7000 });
    observer.disconnect();
    expect(staleSeen).toEqual([]);
    expect(document.body.textContent).not.toContain(`ran on ${DR(2)} · head is ${DR(2)}`);
  }, 12000);
});

describe("F-05a #2 · the chart fits the container PV8 measured (layout9.json)", () => {
  const panes = [
    { pane_id: "price", unit: "price", height_px: 240 },
    { pane_id: "pane-2", unit: "notional", height_px: 110 },
  ];
  it("1440 / 1280 (r03) containers: every pane readable and the sum within the plot region; 1280 r02a scrolls with the cursor buttons outside", () => {
    for (const container of [245, 306, 364, 475, 532]) {
      const room = plotRoomOf(container);
      const { heights, scroll } = fitPaneHeights(panes, room);
      expect(scroll, String(container)).toBe(false);
      expect(heights.price).toBeGreaterThanOrEqual(72);
      expect(heights["pane-2"]).toBeGreaterThanOrEqual(40);
      expect(heights.price + heights["pane-2"] + 2 * PANE_HEAD_PX + PANE_GAP_PX).toBeLessThanOrEqual(room);
    }
    expect(fitPaneHeights(panes, plotRoomOf(186))).toEqual({ heights: { price: 72, "pane-2": 40 }, scroll: true });
  });

  it("the renderer draws the fitted heights from the measured plot region and keeps the keyboard cursor buttons", async () => {
    const callbacks: ((entries: { contentRect: { height: number } }[]) => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: (entries: { contentRect: { height: number } }[]) => void) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const state = pathAFixture("applied");
    const scene = buildScene({ market: { page: state.bars, snapshot: { ref: state.binding.snapshot.ref, digest: state.binding.snapshot.digest } }, previews: [{ preview: state.previews[1], running_preview_id: null }], binding: state.revisions[1].plot_binding });
    render(<div className="an-chart">{svgChartAdapter.render(scene, { onCursor: () => undefined, onBrush: () => undefined, onLegendAction: () => undefined })}</div>);
    const room = plotRoomOf(306);
    act(() => callbacks.forEach((callback) => callback([{ contentRect: { height: room } }])));
    const fit = fitPaneHeights(scene.panes, room);
    expect(document.querySelector("[data-chart-plot]")?.getAttribute("data-chart-fit")).toBe("fit");
    const svgs = [...document.querySelectorAll<SVGElement>(".an-cs-svg")];
    expect(svgs.map((svg) => svg.style.height)).toEqual([`${fit.heights.price}px`, `${fit.heights["pane-2"]}px`]);
    for (const name of ["previous bar", "next bar", "clear cursor"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "chart", "chart.css"), "utf8");
    expect(css).toMatch(/\.an-chart \.an-cs-legend \{[^}]*flex-wrap: nowrap/);
    expect(css).toMatch(/\.an-chart \.an-cs-plot \{[^}]*overflow-y: auto/);
  });
});

describe("F-05a #3 · the one live region says Path A receipts and preview transitions once each", () => {
  it("keeps terminal history silent on load and says a later failure once, with its reason", () => {
    const pv1 = previewDoc(1, { kind: "PROPOSAL" }, { current: false });
    const failed = previewDoc(3, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "FAILED", current: false, terminal_reason: "PREVIEW_SOURCE_REJECTED" });
    const list = previewList([pv1, failed], null, null);
    const seen = new Map<string, string>();
    expect(liveChanges(seen, previewLiveSubjects(list, previewFacts(list), new Map([[failed.preview_id, failed]])))).toEqual([]);
    const later = previewList([pv1, failed, previewDoc(4, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "FAILED", current: false })], null, null);
    const failedDoc = previewDoc(4, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "FAILED", current: false, terminal_reason: "PREVIEW_LOADER_UNAVAILABLE" });
    seen.set(`preview:${PV(4)}`, `preview ${PV(4)} · ${DR(2)} · RUNNING`);
    expect(liveChanges(seen, previewLiveSubjects(later, previewFacts(later), new Map([[failed.preview_id, failed], [failedDoc.preview_id, failedDoc]])))).toEqual([`preview ${PV(4)} · ${DR(2)} · FAILED · PREVIEW_LOADER_UNAVAILABLE`]);
  });

  it("in the screen: apply receipt, then the preview RUNNING, then current; exactly one live region", async () => {
    const state = stateOf("proposal");
    const dr2 = draftRevision({ revision_id: DR(2), seq: 2, kind: "APPLY", parent_revision_id: DR(1), proposal_id: PP, author: "AGENT_PROPOSAL" }, S4_SOURCE_CANDIDATE);
    const { source_text: _s, plot_binding: _b, ...dr2Head } = dr2;
    const runningDoc = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "RUNNING", current: false });
    await open(state, (url, method, _body, s) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        s.revisions = [...s.revisions, dr2];
        s.draft = draftDoc(dr2Head);
        s.proposal = { ...(s.proposal as NonNullable<typeof s.proposal>), state: "ACCEPTED", resulting_revision_id: DR(2) };
        s.snapshot = { ...s.snapshot, snapshot_revision: 5, axes: { ...s.snapshot.axes, proposal: { proposal_id: PP, state: "ACCEPTED" }, draft: { ...s.snapshot.axes.draft!, head_revision_id: DR(2), head_seq: 2 } } };
        return json(201, writeReceipt(dr2Head, { proposal_id: PP }));
      }
      if (method === "POST" && url === `${API}/previews`) {
        s.previews = [{ ...s.previews[0], current: false }, runningDoc];
        s.list = previewList(s.previews, null, PV(2));
        return json(202, runningDoc);
      }
      return undefined;
    });
    const region = document.querySelector("[data-live-region]") as HTMLElement;
    const said: string[] = [];
    const observer = new MutationObserver(() => said.push(region.textContent ?? ""));
    observer.observe(region, { subtree: true, childList: true, characterData: true });
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(said.join(" | ")).toContain(`apply · ${PP} · checkpoint ${DR(2)}`));
    await waitFor(() => expect(said.join(" | ")).toContain(`preview ${PV(2)} · ${DR(2)} · RUNNING`));
    const done = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
    state.previews = [state.previews[0], done];
    state.list = previewList(state.previews, PV(2), null);
    await waitFor(() => expect(said.join(" | ")).toContain(`preview ${PV(2)} · ${DR(2)} · current`), { timeout: 7000 });
    observer.disconnect();
    expect(said.join(" | ").split(`apply · ${PP} · checkpoint ${DR(2)}`).length - 1).toBe(1);
    expect(document.querySelectorAll("[data-live-region]").length).toBe(1);
  }, 12000);
});

describe("F-05a #4–#6 · handoff, verbatim ids, hi-fi alignment", () => {
  it("Next: check the candidate opens 03 with the exact head revision; the strip links 03", async () => {
    serve(stateOf("applied"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[WRITE]}>
          <Routes>
            <Route path="/research/quantbt/ai-native/refine/:sessionId" element={<RefineProbe />} />
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const link = await screen.findByRole("link", { name: "Next: check the candidate → 03 Refine" });
    expect(link.getAttribute("href")).toBe(refinePath(SID));
    // S11-A1 (sweep): with a session every step opens that session (was: the cold entry `AI_NATIVE_REFINE`).
    expect(screen.getByRole("link", { name: "03 Refine" }).getAttribute("href")).toBe(refinePath(SID));
    expect(AI_NATIVE_REFINE).toBe("/research/quantbt/ai-native/refine");
    fireEvent.click(link);
    const probe = await screen.findByTestId("refine-probe");
    expect(probe.textContent).toBe(`${refinePath(SID)} ${JSON.stringify({ source_ref: { kind: "WORKSPACE_REVISION", draft_id: DFT, revision_id: DR(2), digest: state2Digest() } })}`);
  });

  it("the Inputs pin header prints the revision id verbatim (no case transform)", async () => {
    await open(stateOf("applied"));
    await proposalCardEl();
    fireEvent.click(screen.getByRole("tab", { name: "Inputs" }));
    const th = await waitFor(() => {
      const element = document.querySelector("[data-inputs-table] th.an-th-id");
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(th.textContent).toBe(DR(2));
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
    expect(css).toMatch(/\.an-table th\.an-th-id \{[^}]*text-transform: none/);
  });

  // S12-A3I (A3 §13.2): Apply confirms a source change; "approval" is the compute approval of 04.
  it("the header chip reads `awaiting confirmation` while the proposal is PROPOSED; the CTA reason prints the spec text alone", async () => {
    await open(stateOf("proposal"));
    await waitFor(() => expect(document.querySelector("[data-activity-chip]")?.textContent).toBe("awaiting confirmation"));
    cleanup();
    vi.unstubAllGlobals();
    await open(stateOf("applied"));
    await waitFor(() => expect(within(headerCta()).getByText(APPLY_REASON_APPLIED).textContent).toBe("applied · next: check in 03"));
  });
});

function state2Digest(): string {
  return pathAFixture("applied").snapshot.axes.draft!.head_digest;
}

/* ------------------------------------------------------------ S4-A1 F-06 (PV8 round 2) */

describe("F-06 · chart below the sum of minimums, one live region, no re-announcement", () => {
  it("a measured plot below 112 px keeps panes 72 / 40, scrolls the plot body only, and keeps the cursor buttons outside it", () => {
    const callbacks: ((entries: { contentRect: { height: number } }[]) => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: (entries: { contentRect: { height: number } }[]) => void) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const state = pathAFixture("applied");
    const scene = buildScene({ market: { page: state.bars, snapshot: { ref: state.binding.snapshot.ref, digest: state.binding.snapshot.digest } }, previews: [{ preview: state.previews[1], running_preview_id: null }], binding: state.revisions[1].plot_binding });
    render(<div className="an-chart">{svgChartAdapter.render(scene, { onCursor: () => undefined, onBrush: () => undefined, onLegendAction: () => undefined })}</div>);
    act(() => callbacks.forEach((callback) => callback([{ contentRect: { height: 96 } }])));
    const plot = document.querySelector("[data-chart-plot]") as HTMLElement;
    expect(plot.getAttribute("data-chart-fit")).toBe("scroll");
    expect([...plot.querySelectorAll<SVGElement>(".an-cs-svg")].map((svg) => svg.style.height)).toEqual(["72px", "40px"]);
    for (const name of ["previous bar", "next bar", "clear cursor"]) {
      const button = screen.getByRole("button", { name });
      expect(plot.contains(button)).toBe(false);
    }
    const legend = document.querySelector("[data-chart-legend]") as HTMLElement;
    expect(plot.contains(legend)).toBe(false);
    const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "chart", "chart.css"), "utf8");
    expect(css).toMatch(/\.an-chart \.an-cs-plot > \.an-cs-pane \{[^}]*flex: none/);
    expect(css).toMatch(/\.an-chart \.an-cs-plot\[data-chart-fit="scroll"\] \{[^}]*overflow-y: auto/);
    /* The measured head rows replace the estimate: wrapped heads leave less room, so the minimums decide. */
    expect(fitPaneHeights(scene.panes, 160, 60)).toEqual({ heights: { price: 72, "pane-2": 40 }, scroll: true });
    expect(fitPaneHeights(scene.panes, 160, 40).scroll).toBe(false);
  });

  it("never re-announces an old preview because its role or current-ness changed; only its own status change is said", () => {
    const seen = new Map<string, string>();
    const pv1 = previewDoc(1, { kind: "PROPOSAL" });
    const before = previewList([pv1], PV(1), null);
    expect(liveChanges(seen, previewLiveSubjects(before, previewFacts(before), new Map([[pv1.preview_id, pv1]])))).toEqual([]);
    /* After Apply: pv_1 is no longer current and pv_2 runs → only pv_2 is said. */
    const running = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "RUNNING", current: false });
    const during = previewList([{ ...pv1, current: false }, running], null, PV(2));
    expect(liveChanges(seen, previewLiveSubjects(during, previewFacts(during), new Map([[running.preview_id, running]])))).toEqual([`preview ${PV(2)} · ${DR(2)} · RUNNING`]);
    /* pv_2 finishes: one line for pv_2; pv_1 stays silent. */
    const done = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE });
    const after = previewList([{ ...pv1, current: false }, done], PV(2), null);
    expect(liveChanges(seen, previewLiveSubjects(after, previewFacts(after), new Map([[done.preview_id, done]])))).toEqual([`preview ${PV(2)} · ${DR(2)} · current`]);
    /* After Undo: pv_2 loses current-ness (still SUCCEEDED) → silent; the reused pv_6 first seen terminal → silent history. */
    const reused = previewDoc(6, { kind: "WORKSPACE_REVISION", revision: 5, text: S4_SOURCE_BASE }, { reused_from_preview_id: PV(4) });
    const undone = previewList([{ ...pv1, current: false }, { ...done, current: false }, reused], PV(6), null);
    const lines = liveChanges(seen, previewLiveSubjects(undone, previewFacts(undone), new Map([[reused.preview_id, reused]])));
    expect(lines.filter((line) => line.includes(PV(1)) || line.includes(PV(2)))).toEqual([]);
    const subject: LiveSubject = { key: "apply:x", text: "apply · x", state: "apply · x", news: true };
    expect(liveChanges(seen, [subject])).toEqual(["apply · x"]);
    expect(liveChanges(seen, [subject])).toEqual([]);
  });
});

// S11-B1
describe("S11-B1 · BR-60 the pins a preview carries, BR-59 the declared label, F7-22 the preview after Apply", () => {
  const VOL_LEN_MISSING = "pins required · vol_len · no value selected · a range gets no invented default";

  function applyServer(contractOfDr2: unknown) {
    const state = stateOf("proposal");
    const dr2 = draftRevision({ revision_id: DR(2), seq: 2, kind: "APPLY", parent_revision_id: DR(1), proposal_id: PP, author: "AGENT_PROPOSAL" }, S4_SOURCE_CANDIDATE);
    const { source_text: _s, plot_binding: _b, ...dr2Head } = dr2;
    const pv2: AiNativePreview = previewDoc(2, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "RUNNING", current: false });
    const extra: Override = (url, method, _body, s) => {
      if (method === "POST" && url === `${API}/proposals/${PP}/apply`) {
        s.revisions = [...s.revisions, dr2];
        s.draft = draftDoc(dr2Head);
        s.proposal = { ...(s.proposal as NonNullable<typeof s.proposal>), state: "ACCEPTED", resulting_revision_id: DR(2) };
        s.snapshot = { ...s.snapshot, snapshot_revision: 5, axes: { ...s.snapshot.axes, proposal: { proposal_id: PP, state: "ACCEPTED" }, draft: { ...s.snapshot.axes.draft!, head_revision_id: DR(2), head_seq: 2 } } };
        return json(201, writeReceipt(dr2Head, { proposal_id: PP }));
      }
      if (method === "GET" && url === `${API}/drafts/${DFT}/revisions/${DR(2)}/contract`) return json(200, contractOfDr2, { ETag: '"contract-dr2"' });
      if (method === "POST" && url === `${API}/previews`) return json(202, pv2);
      return undefined;
    };
    return { state, extra };
  }

  async function applyNow() {
    const apply = within(headerCta()).getByRole("button", { name: "Apply change" }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(posts("/apply").length).toBe(1));
  }

  it("after Apply, a declared range with no value sends no preview and says why (never `{}`, never the agent's suggestion)", async () => {
    const { state, extra } = applyServer(contractDoc([...s4Parameters(), rangeParameter("vol_len", 24, 80, { suggested: { value: 24, preview_id: PV(1) } })]));
    await open(state, extra);
    await applyNow();
    await waitFor(() => expect(calls.some((call) => call.url === `${API}/drafts/${DFT}/revisions/${DR(2)}/contract`)).toBe(true));
    await waitFor(() => expect(document.querySelector('[data-path-a-note="preview"]')?.textContent).toBe(`Update chart · not requested · ${VOL_LEN_MISSING}`));
    expect(posts("/previews")).toEqual([]);
  });

  it("after Apply, every declared pin carried: the request repeats the proposal preview's pins verbatim, so the server reuses it (F7-22)", async () => {
    const { state, extra } = applyServer(contractDoc(s4Parameters()));
    await open(state, extra);
    await applyNow();
    await waitFor(() => expect(posts("/previews").length).toBe(1));
    const body = posts("/previews")[0].body as { pins: unknown; target: unknown };
    expect(body.target).toEqual({ kind: "WORKSPACE_REVISION", revision_id: DR(2) });
    expect(body.pins).toEqual(state.previews[0].spec.pins);
    expect(body.pins).toEqual({ fast: 12, slow: 48, gate: { decimal: "0.006" }, notional: 1000 });
  });

  it("prints the head's declared label in the identity and closes Update chart when a head range has no value", async () => {
    const state = stateOf("proposal");
    state.draft = draftDoc({ ...state.draft.head, version_label: "1.0.0", contract_parse: { state: "PARSED", reason_code: null } });
    state.list = previewList(state.previews, null, null);
    const contract = contractDoc([...s4Parameters(), rangeParameter("vol_len", 24, 80)], {}, S4_SOURCE_BASE, DR(1));
    await open(state, (url, method) => (method === "GET" && url === `${API}/drafts/${DFT}/revisions/${DR(1)}/contract` ? json(200, contract) : undefined));
    await waitFor(() => expect(document.querySelector(".an-identity-rest")?.textContent).toContain(`· ${DR(1)} · declared 1.0.0 · workspace draft ·`));
    const update = screen.getByRole("button", { name: "Update chart" }) as HTMLButtonElement;
    await waitFor(() => expect(update.getAttribute("title")).toBe(VOL_LEN_MISSING));
    expect(update.disabled).toBe(true);
  });
});
// end S11-B1
