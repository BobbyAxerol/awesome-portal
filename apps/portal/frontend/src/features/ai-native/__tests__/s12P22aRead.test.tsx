/**
 * S12-P24 · screen 05 Read results, the gaps the real-lane grade left
 * (UI_FIXTURE lane: fetch is stubbed; nothing here is a real-lane receipt).
 *
 *  - QF-05-16 Send to full verification carries the alpha and version the
 *    Hub publishes for the run this screen reads (New Run's `?alpha=&av=`).
 *  - QF-05-12 the readout card draws params, modelled events, fold and
 *    sampling, each from the read that publishes it or as a typed absence.
 *  - QF-05-13 a finding opens the source context it cites; Back marks it.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeEvent, AiNativeReadout } from "../api/types";
import { reasonText } from "../state/axes";
import { affordance, json, listPage, readFixture, RUN_A, s7Fixture, session, SID, type ReadFixture } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

type Call = { url: string; method: string };
let calls: Call[] = [];
type Override = (url: string, method: string) => Response | undefined;
type Fixture = ReadFixture & { readout?: AiNativeReadout };

function activityPage(items: AiNativeEvent[]) {
  const last = items.length > 0 ? items[items.length - 1].sequence : 0;
  return { schema_version: "ai_native.activity_page.v1", session_id: SID, items, next_after_seq: null, has_more: false, event_cursor: last, as_of_utc_ms: 1 };
}

function serve(fixture: Fixture, extra?: Override) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method });
      const answer = extra?.(url, method);
      if (answer) return answer;
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
      if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
      if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(fixture.requestedSpec.status, fixture.requestedSpec.body);
      if (url.startsWith("/api/v1/quantbt/runs")) return json(200, { items: [], page: { has_more: false } });
      if (url.includes("/readout") && fixture.readout) return json(200, fixture.readout, { ETag: fixture.readout.etag });
      if (url.includes("/exposures")) return json(200, fixture.exposures);
      if (url.includes("/profiles/")) return json(200, fixture.profile);
      if (url.includes("/snapshot")) return json(200, fixture.snapshot);
      if (url.includes("/activity")) return json(200, activityPage(fixture.activity));
      return json(200, listPage([session()]));
    }),
  );
}

/** A landing screen that says where it is and can go Back. */
function Marker({ name }: { name: string }) {
  const params = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <div data-testid="marker">{`${name} ${Object.values(params).join(" ")}`.trim()}</div>
      <div data-testid="marker-search">{location.search}</div>
      <button type="button" onClick={() => navigate(-1)}>
        Go back
      </button>
    </div>
  );
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/:runId/evidence" element={<Marker name="hub" />} />
          <Route path="/research/quantbt/runs/new" element={<Marker name="new-run" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const READ = `/research/quantbt/ai-native/read-results/${SID}`;

async function openRead(fixture: Fixture, extra?: Override) {
  serve(fixture, extra);
  renderAt(READ);
  await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
  await waitFor(() => expect(document.querySelector("[data-results-grid] [data-result-row]")).not.toBeNull());
}

/** The Hub of the fixture with `core` extended the way the real read publishes it. */
function withCore<F extends Fixture>(fixture: F, core: Record<string, unknown>): F {
  const body = fixture.hub.body as { core: Record<string, unknown> };
  return { ...fixture, hub: { ...fixture.hub, body: { ...body, core: { ...body.core, ...core } } } };
}

const available = { state: "AVAILABLE", reason_code: null };
const bound = (alpha: string, version: string) => ({ run_identity: { binding: { alpha_id: alpha, alpha_name: alpha, alpha_version_id: version, availability: available } } });

/** The Hub read is in once a metric cell reads PRESENT. */
async function hubRead() {
  await waitFor(() => expect(document.querySelector('[data-result-row="sharpe"] .v')?.textContent).toContain("PRESENT"));
}

function openActions() {
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  return document.querySelector("[data-actions-popover]") as HTMLElement;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S12-P24 · 05 Send to full verification (QF-05-16)", () => {
  it("opens New Run bound to the alpha and version the Hub publishes for this run; nothing is posted", async () => {
    await openRead(withCore(readFixture("available"), bound("alpha one", "av_1&x")));
    await hubRead();
    const button = within(openActions()).getByRole("button", { name: "Send to full verification" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.title).toContain("av_1&x");
    fireEvent.click(button);
    expect((await screen.findByTestId("marker")).textContent).toBe("new-run");
    /* A3-F (DX-339): from 05 the link also names the run read, so New Run copies its declaration onto Optimization. */
    expect(screen.getByTestId("marker-search").textContent).toBe(`?alpha=alpha+one&av=av_1%26x&from=${RUN_A}&step=optimization`);
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("a run the Hub binds to nothing stays closed with the Hub's reason; New Run is not opened empty", async () => {
    const scratch = { run_identity: { binding: { alpha_id: null, alpha_name: null, alpha_version_id: null, availability: { state: "NOT_APPLICABLE", reason_code: "P13_SCRATCH_RUN_HAS_NO_PUBLISHABLE_ALPHA_BINDING" } } } };
    await openRead(withCore(readFixture("available"), scratch));
    await hubRead();
    const pop = openActions();
    expect((within(pop).getByRole("button", { name: "Send to full verification" }) as HTMLButtonElement).disabled).toBe(true);
    expect(pop.textContent).toContain("Send to full verification · no alpha version to bind · P13_SCRATCH_RUN_HAS_NO_PUBLISHABLE_ALPHA_BINDING");
  });

  it("the server's new_run row gates it: disabled, its reason shows and nothing opens", async () => {
    const fixture = withCore(readFixture("available"), bound("alpha one", "av_1"));
    const row = affordance({ action_id: "navigation.resolve", effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "new_run", ref: null }, enabled: false, reason_code: "AI_NATIVE_REASON_FLAG_OFF" });
    await openRead({ ...fixture, snapshot: { ...fixture.snapshot, available_actions: [...fixture.snapshot.available_actions, row] } });
    await hubRead();
    const pop = openActions();
    expect((within(pop).getByRole("button", { name: "Send to full verification" }) as HTMLButtonElement).disabled).toBe(true);
    expect(pop.textContent).toContain(`Send to full verification · ${reasonText("AI_NATIVE_REASON_FLAG_OFF")}`);
  });

  it("a Hub without run_identity says so in words", async () => {
    await openRead(readFixture("available"));
    await hubRead();
    expect(openActions().textContent).toContain("Send to full verification · no alpha version to bind · run_identity not published by this Hub");
  });
});

/* --------------------------------------------------------- the readout */

const readoutRow = (key: string) => document.querySelector(`[data-readout-row="${key}"] .v`) as HTMLElement;

const SERIES = (revision: string | null, sample: { source_observation_count: number | null; emitted_point_count: number; sampling: string | null }) => ({
  schema_version: "research.evidence-series.v1",
  run_id: RUN_A,
  revision,
  etag: '"series-1"',
  kind: "EQUITY_OOS",
  availability: available,
  source_sample: sample,
  values: [],
});

const NATIVE = { fills_count: 12, orders_count: null, replay_authority: "RETAINED_ENGINE_AUDIT_ONLY_NOT_BROKER_EVENTS", position_unit: "CONTRACT_QUANTITY", target_notional: "2000", clock: "KNOWN_CLOSE_NEXT_BAR_CLOSE", execution_route: "reactive" };

function withPins<F extends Fixture>(fixture: F, overrides: unknown[]): F {
  const body = fixture.requestedSpec.body as { requested_spec: Record<string, unknown> };
  return { ...fixture, requestedSpec: { ...fixture.requestedSpec, body: { ...body, requested_spec: { ...body.requested_spec, parameter_space_overrides: overrides } } } };
}

const seriesRoute = (revision: string | null) => (url: string) =>
  url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence/series`) ? json(200, SERIES(revision, { source_observation_count: 720, emitted_point_count: 192, sampling: "EXTREMA_BUCKET_V1" })) : undefined;

async function openCard(fixture: Fixture, extra?: Override) {
  await openRead(fixture, extra);
  await waitFor(() => expect(document.querySelector("[data-memory-readout]")).not.toBeNull());
  await hubRead();
}

describe("S12-P24 · the readout's params, modelled events, fold and sampling (QF-05-12)", () => {
  const hubRevision = (fixture: Fixture) => (fixture.hub.body as { revision: string }).revision;

  it("draws each from the read that publishes it: the requested spec's pins, the Hub's execution facts, its fold navigation, the series' own sample", async () => {
    const fixture = withPins(
      withCore(s7Fixture("probe"), { fold_navigation: { observed_folds: [1], published_fold_count: 1, availability: available }, native_execution: NATIVE }),
      [{ name: "fast", kind: "pin", value: 10 }, { name: "gate", kind: "pin", value: "0.002" }, { name: "slow", kind: "pin", value: 40 }, { name: "width", kind: "sweep", low: 1, high: 3 }],
    );
    await openCard(fixture, seriesRoute(hubRevision(fixture)));
    await waitFor(() => expect(readoutRow("params").textContent).toBe("fast 10 · gate 0.002 · slow 40"));
    expect(readoutRow("params").className).not.toContain("absent");
    expect(readoutRow("params").title).toContain("parameter_space_overrides");
    expect(readoutRow("modelled").textContent).toBe("fills 12 · orders not published · modelled · RETAINED_ENGINE_AUDIT_ONLY_NOT_BROKER_EVENTS");
    expect(readoutRow("fold").textContent).toBe("AVAILABLE · 1 published · observed 1 · Hub navigation entry · fixed windows · no OOS claim");
    expect(readoutRow("fold").title).toContain("core.fold_navigation");
    expect(readoutRow("limits").title).toContain("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM");
    await waitFor(() => expect(readoutRow("sampling").textContent).toBe("EQUITY_OOS · EXTREMA_BUCKET_V1 · 192 of 720 points"));
    expect(document.querySelector('[data-readout-row="modelled"] .k')?.textContent).toBe("modelled events");
  });

  it("a batch readout covers many runs: a value says it is the pinned run's", async () => {
    const fixture = withPins(s7Fixture("available"), [{ name: "fast", kind: "pin", value: 10 }]);
    await openCard(fixture, seriesRoute(hubRevision(fixture)));
    await waitFor(() => expect(readoutRow("params").textContent).toContain("fast 10 · pinned run"));
    expect(readoutRow("params").textContent).toContain(RUN_A.slice(0, 12));
    expect(readoutRow("params").title.startsWith(readoutRow("params").textContent ?? "")).toBe(true);
  });

  it("a run without the fixed-window limit keeps the Hub's count and drops the fixed-window words", async () => {
    const base = withCore(s7Fixture("probe"), { fold_navigation: { observed_folds: [1, 2, 3], published_fold_count: 3, availability: available } });
    await openCard({ ...base, readout: { ...base.readout, limits: [] } }, seriesRoute(hubRevision(base)));
    await waitFor(() => expect(readoutRow("fold").textContent).toBe("AVAILABLE · 3 published · observed 1 2 3"));
  });

  it("each absence is typed, never 0, a dash or N/A", async () => {
    const fixture = withCore(s7Fixture("probe"), { fold_navigation: { observed_folds: [], published_fold_count: null, availability: { state: "NOT_PUBLISHED", reason_code: "P13_FOLD_SET_NOT_PUBLISHED" } } });
    await openCard(fixture, (url) => (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence/series`) ? json(404, { error: { code: "RUN_NOT_FOUND", message: "not found" } }) : undefined));
    await waitFor(() => expect(readoutRow("params").textContent).toBe("NOT_RECORDED · no pin in the requested spec"));
    expect(readoutRow("modelled").textContent).toBe("NOT_PUBLISHED · core.native_execution not in this Hub · Open replay shows what this run published"); // S12-P29: Replay publishes no events for such a run
    expect(readoutRow("fold").textContent).toBe("NOT_PUBLISHED · P13_FOLD_SET_NOT_PUBLISHED");
    await waitFor(() => expect(readoutRow("sampling").textContent).toBe("NOT_READ · the sampled series is not readable"));
    for (const key of ["params", "modelled", "fold", "sampling"]) expect(readoutRow(key).className).toContain("absent");
  });

  it("a Hub without fold_navigation, a series at another revision and an unread requested spec say which", async () => {
    const fixture = { ...s7Fixture("probe"), requestedSpec: { status: 404, body: { error: { code: "RUN_NOT_FOUND", message: "not found" } } } };
    await openCard(fixture, seriesRoute("p13r1_other"));
    await waitFor(() => expect(readoutRow("params").textContent).toBe("NOT_READ · requested spec not readable"));
    expect(readoutRow("fold").textContent).toBe("NOT_PUBLISHED · core.fold_navigation not in this Hub");
    await waitFor(() => expect(readoutRow("sampling").textContent).toBe("NOT_READ · the series answered at another revision"));
  });

  it("the historical facts are not read into the current-source lane; pins belong to the run and stay", async () => {
    const base = withPins(withCore(s7Fixture("probe"), { fold_navigation: { observed_folds: [1], published_fold_count: 1, availability: available }, native_execution: NATIVE }), [{ name: "fast", kind: "pin", value: 10 }]);
    const snapshot = { ...base.snapshot, context: { ...base.snapshot.context, pinned_refs: [...base.snapshot.context.pinned_refs, { ref_kind: "UI_SELECTION" as const, ref: "lane:CURRENT_SOURCE" }] } };
    await openRead({ ...base, snapshot }, seriesRoute(hubRevision(base)));
    await waitFor(() => expect(readoutRow("params")?.textContent).toBe("fast 10"));
    const other = "NOT_READ · historical lane fact · this view reads current-source";
    for (const key of ["fold", "sampling"]) expect(readoutRow(key).textContent).toBe(other);
  });

  /* S12-P29 (QF-05-12): the modelled events a run really publishes: the retained lane's transition ledger. */
  describe("the current-source lane reads the transition ledger", () => {
    const TRANSITIONS = `/api/v1/quantbt/runs/${RUN_A}/current-source/replay/transitions`;
    const ledger = (count: number | null, availability: { state: string; reason_code: string | null } = available) => ({
      schema_version: "research.current-source-replay-transitions.v1",
      semantics: "TARGET_TRANSITION_SETTLED_AT_CLOSE_NOT_A_FILL",
      availability,
      source_transition_count: count,
      rows: [],
      page: { limit: 1, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "SOURCE_TABLE_ORDINAL_ASC" },
    });
    const onLane = <F extends Fixture>(base: F): F => ({ ...base, snapshot: { ...base.snapshot, context: { ...base.snapshot.context, pinned_refs: [...base.snapshot.context.pinned_refs, { ref_kind: "UI_SELECTION" as const, ref: "lane:CURRENT_SOURCE" }] } } });
    const route = (answer: (url: string) => Response) => (url: string) => (url.startsWith(TRANSITIONS) ? answer(url) : undefined);
    const modelled = async (fixture: Fixture, answer: (url: string) => Response) => {
      await openRead(fixture, route(answer));
      await waitFor(() => expect(readoutRow("modelled")?.textContent).not.toMatch(/^reading/));
      return readoutRow("modelled");
    };

    it("draws the ledger's own count as a modelled value, never a fill; one bounded read", async () => {
      const row = await modelled(onLane(s7Fixture("probe")), () => json(200, ledger(8)));
      expect(row.textContent).toBe("target transitions 8 · settled at the close · modelled · not a fill");
      expect(row.className).not.toContain("absent");
      expect(row.title).toContain("TARGET_TRANSITION_SETTLED_AT_CLOSE_NOT_A_FILL");
      expect(row.title).toContain("GET current-source/replay/transitions");
      const reads = calls.filter((call) => call.url.startsWith(TRANSITIONS));
      expect(reads).toHaveLength(1);
      expect(reads[0].url).toContain("limit=1");
      expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
    });

    it("a published zero is the ledger's zero; an unpublished count is never one", async () => {
      expect((await modelled(onLane(s7Fixture("probe")), () => json(200, ledger(0)))).textContent).toBe("target transitions 0 · settled at the close · modelled · not a fill");
      cleanup();
      const row = await modelled(onLane(s7Fixture("probe")), () => json(200, ledger(null)));
      expect(row.textContent).toBe("AVAILABLE · transition count not published");
      expect(row.className).toContain("absent");
    });

    it("a fixed run's not-applicable answer and an unavailable ledger keep the server's reason", async () => {
      const lane = { schema_version: "research.current-source-not-applicable.v1", availability: { state: "NOT_APPLICABLE", reason_code: "RS02_RETAINED_WFO_LANE_NOT_APPLICABLE_TO_IMPORTED_FIXED_QUALIFICATION" } };
      const row = await modelled(onLane(s7Fixture("probe")), () => json(200, lane));
      expect(row.textContent).toBe("NOT_APPLICABLE · RS02_RETAINED_WFO_LANE_NOT_APPLICABLE_TO_IMPORTED_FIXED_QUALIFICATION");
      expect(row.className).toContain("absent");
      cleanup();
      const none = await modelled(onLane(s7Fixture("probe")), () => json(200, ledger(null, { state: "NOT_PUBLISHED", reason_code: "RS02_TRANSITIONS_NOT_RETAINED" })));
      expect(none.textContent).toBe("NOT_PUBLISHED · RS02_TRANSITIONS_NOT_RETAINED");
    });

    it("a refused read says so and never reads as a count", async () => {
      const row = await modelled(onLane(s7Fixture("probe")), () => json(409, { error: { code: "RESEARCH_CURRENT_SOURCE_NOT_RETAINED", message: "x" } }));
      expect(row.textContent).toBe("NOT_READ · the transition ledger is not readable");
      expect(row.className).toContain("absent");
    });

    it("while the read is in flight the row says it is reading (loading is not an absence of events)", async () => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      serve(onLane(s7Fixture("probe")));
      const stubbed = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (url.startsWith(TRANSITIONS)) {
          await gate;
          return json(200, ledger(8));
        }
        return stubbed(url, init);
      });
      renderAt(READ);
      await waitFor(() => expect(readoutRow("modelled")?.textContent).toBe("reading the transition ledger"));
      expect(readoutRow("modelled").className).toContain("absent");
      release();
      await waitFor(() => expect(readoutRow("modelled").textContent).toBe("target transitions 8 · settled at the close · modelled · not a fill"));
    });

    it("the historical lane never reads the retained ledger: lanes are not combined", async () => {
      await openCard(s7Fixture("probe"));
      expect(readoutRow("modelled").textContent).toContain("NOT_PUBLISHED · core.native_execution not in this Hub");
      expect(calls.filter((call) => call.url.includes("/current-source/replay"))).toHaveLength(0);
    });
  });

  it("with the readout off nothing asks for the series: the S2 screen reads what it read", async () => {
    await openRead(readFixture("available"));
    await hubRead();
    expect(calls.filter((call) => call.url.includes("/evidence/series"))).toHaveLength(0);
  });

  it("S12-P29: with the readout off nothing asks for the ledger on the current-source lane", async () => {
    const base = readFixture("available");
    await openRead({ ...base, snapshot: { ...base.snapshot, context: { ...base.snapshot.context, pinned_refs: [...base.snapshot.context.pinned_refs, { ref_kind: "UI_SELECTION" as const, ref: "lane:CURRENT_SOURCE" }] } } });
    expect(calls.filter((call) => call.url.includes("/current-source/replay"))).toHaveLength(0);
  });

  it("without a pinned run each row says so", async () => {
    const base = s7Fixture("probe");
    serve({ ...base, snapshot: { ...base.snapshot, context: { ...base.snapshot.context, pinned_refs: base.snapshot.context.pinned_refs.filter((pin) => pin.ref_kind !== "RUN") } } });
    renderAt(READ);
    await waitFor(() => expect(document.querySelector("[data-memory-readout]")).not.toBeNull());
    for (const key of ["params", "modelled", "fold", "sampling"]) expect(readoutRow(key).textContent).toBe("UNBOUND · no run selected");
  });
});

/* -------------------------------------------------------------- findings */

describe("S12-P24 · a finding opens the source context it cites (QF-05-13)", () => {
  const RECORD = "obs_xgs25vkchk2i4ml4unpd";
  const CITED = "rrun_55555555555555555555555555555555";

  it("a sourced value opens the Hub of the run it cites; Back marks that value, nothing is written", async () => {
    await openCard(s7Fixture("available"));
    const open = document.querySelector(`[data-readout-source="${RECORD}"]`) as HTMLButtonElement;
    expect(open.getAttribute("aria-label")).toBe(`open source of ${RECORD}`);
    fireEvent.click(open);
    expect((await screen.findByTestId("marker")).textContent).toBe(`hub ${CITED}`);
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(document.querySelector(`[data-readout-source="${RECORD}"]`)?.getAttribute("aria-current")).toBe("true"));
    expect(screen.getByRole("tab", { name: "QuantBT Results" }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll("[aria-current='true'][data-focused]")).toHaveLength(1);
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("a finding with no cited run offers no control, the row keeps its value", async () => {
    const base = s7Fixture("available");
    const sourced = base.readout.sourced.map((entry) => ({ ...entry, run_id: null }));
    await openCard({ ...base, readout: { ...base.readout, sourced } });
    expect(document.querySelector("[data-readout-source]")).toBeNull();
    expect(readoutRow("sourced").textContent).toContain("NET_RETURN_FRACTION · PRESENT");
  });

  it("an Evidence finding card opens the run it cites; Back marks the card", async () => {
    const base = s7Fixture("available");
    await openCard(base);
    const observation = base.profile.observations.find((record) => record.run_id !== null)!;
    const card = document.querySelector(`[data-record="${observation.record_id}"]`) as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: `open source of ${observation.record_id}` }));
    expect((await screen.findByTestId("marker")).textContent).toBe(`hub ${observation.run_id}`);
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(document.querySelector(`[data-record="${observation.record_id}"]`)?.getAttribute("aria-current")).toBe("true"));
  });

  it("an Evidence finding with no run says so and offers no control", async () => {
    const base = s7Fixture("available");
    const first = base.profile.observations[0]!;
    await openCard({ ...base, profile: { ...base.profile, observations: [{ ...first, run_id: null }] } });
    const card = document.querySelector(`[data-record="${first.record_id}"]`) as HTMLElement;
    expect(within(card).queryByRole("button", { name: `open source of ${first.record_id}` })).toBeNull();
    expect(card.textContent).toContain("no run cited");
  });
});
