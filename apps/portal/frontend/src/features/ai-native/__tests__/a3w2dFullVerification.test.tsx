/**
 * A3 W2D (A3 §7.1, §7.2, §7.6) · 05 names the search New Run opens on, records the run handed back as the experiment's
 * full verification, and 05 / 06 read it from the experiment axis with its evidence typed until read.
 * UI_FIXTURE lane: fetch is stubbed with the A3-F canonical fixtures and typed variants; the real spec
 * `a3f-full-verification-return.real-spec.ts` names what the closing proves on the cell.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SetupOptions } from "../../../research/setupClient";
import { AiNativeModule } from "../AiNativeModule";
import { fullVerificationHref } from "../routes";
import { FullVerificationLine, fullVerificationWords } from "../shell/FullVerificationLine";
import { fullVerificationNote, fullVerificationOffer, verificationTarget } from "../state/fullVerification";
import { json, listPage, readFixture, requestedSpec, RUN_A, session, SID, type ReadFixture } from "./fixtures";

vi.mock("../../../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_memory_a" }, access: { kind: "unavailable", requestId: null } }) };
});

const ROOT = join(__dirname, "..", "..", "..", "..", "..", "..", "..");
const contract = <T,>(name: string): T => JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures", name), "utf8")) as T;
const FIXED = contract<SetupOptions>("research-run-setup-options.fixed.valid.json");
const FIXED_PROFILE = FIXED.profiles[0]!;
/** The cell's built-in answer (A3-F inventory 2026-11-03): two advanced profiles enabled beside the fixed one. */
const WITH_SEARCH: SetupOptions = {
  ...FIXED,
  profiles: [
    FIXED_PROFILE,
    { ...FIXED_PROFILE, profile_id: "p10.delta-signal-notional-wfo.v2", protocol: "advanced", trial_count: { min: 3, max: 3 }, trial_default: 3 },
    { ...FIXED_PROFILE, profile_id: "p10.delta-signal-notional-causal-inner.v1", protocol: "advanced", optimization_schedule: "per_fold_causal", trial_count: { min: 3, max: 3 }, trial_default: 3, trial_scope: "PER_OUTER_FOLD_STUDY", max_total_trials: 48 },
    { ...FIXED_PROFILE, profile_id: "p10.vn-stock-daily-observed-fixed.v1", state: "DISABLED", reason_code: "PROFILE_DATASET_NOT_ADMITTED" },
  ],
};
const RETURNED = "rrun_ffff0000ffff0000ffff0000ffff0000";
const READ = `/research/quantbt/ai-native/read-results/${SID}`;
const available = { state: "AVAILABLE", reason_code: null };

type Call = { url: string; method: string; body: string | null };
let calls: Call[] = [];
let verificationAnswer: { status: number; body: unknown } = { status: 201, body: null };

function withHubBinding(fixture: ReadFixture, alpha: string, version: string): ReadFixture {
  const body = fixture.hub.body as { core: Record<string, unknown> };
  const spec = requestedSpec();
  return {
    ...fixture,
    hub: { ...fixture.hub, body: { ...body, core: { ...body.core, run_identity: { binding: { alpha_id: alpha, alpha_name: alpha, alpha_version_id: version, availability: available } } } } },
    requestedSpec: { status: 200, body: { ...spec, requested_spec: { ...spec.requested_spec, data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" } } } },
  };
}

function serve(fixture: ReadFixture, setup: SetupOptions | null) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: typeof init?.body === "string" ? init.body : null });
    if (url.includes("/full-verifications") && method === "POST") return json(verificationAnswer.status, verificationAnswer.body);
    if (url.startsWith("/api/v1/research/runs/setup-options")) return setup ? json(200, setup) : json(503, { error: { code: "RESEARCH_SETUP_UNAVAILABLE", message: "x" }, request_id: "r" });
    if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/current-source/evidence`)) return json(fixture.currentSource.status, fixture.currentSource.body);
    if (url.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)) return json(fixture.hub.status, fixture.hub.body);
    if (url.startsWith(`/api/v1/research/runs/${RUN_A}/requested-spec`)) return json(fixture.requestedSpec.status, fixture.requestedSpec.body);
    if (url.startsWith("/api/v1/quantbt/runs")) return json(200, { items: [], page: { has_more: false } });
    if (url.includes("/context") && method === "PATCH") return json(200, { schema_version: "ai_native.context_patch.v1", session_id: SID, context_revision: 9, manifest: fixture.snapshot.context.manifest, pinned_refs: [] });
    if (url.includes("/exposures")) return json(200, fixture.exposures);
    if (url.includes("/profiles/")) return json(200, fixture.profile);
    if (url.includes("/snapshot")) return json(200, fixture.snapshot);
    if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: fixture.activity, next_after_seq: null, has_more: false, event_cursor: 2, as_of_utc_ms: 1 });
    return json(200, listPage([session()]));
  }));
}

function Landing({ name }: { name: string }) {
  const location = useLocation();
  return (
    <div>
      <div data-testid="landing">{name}</div>
      <div data-testid="landing-search">{location.search}</div>
      <div data-testid="landing-state">{JSON.stringify(location.state ?? null)}</div>
    </div>
  );
}

function renderRead(entry: string | { pathname: string; state: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          <Route path="/research/quantbt/runs/new" element={<Landing name="new-run" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openRead(fixture: ReadFixture, setup: SetupOptions | null, entry: string | { pathname: string; state: unknown } = READ) {
  serve(fixture, setup);
  renderRead(entry);
  await waitFor(() => expect(document.querySelector('[data-screen="05 Read Results"]')).not.toBeNull());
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


const XPT = "xpt_aaaaaaaaaaaaaaaaaaaa";
const PLAN = "pl_bbbbbbbbbbbbbbbbbbbb";
const NODE = "nod_cccccccccccccccccccc";
const AXIS = {
  verification_id: "fvr_dddddddddddddddddddd", run_id: RETURNED, parent_run_id: RUN_A, relation: "CLONE_OF" as const, plan_revision_id: PLAN, node_id: NODE, lane: "CURRENT_SOURCE" as const,
  protocol: { protocol: "advanced" as const, optimization_mode: "mode_1_decay", optimization_schedule: "per_fold_causal", execution_profile_id: "p10.delta-signal-notional-causal-inner.v1" },
  recorded_at_utc_ms: 1_790_000_000_000, evidence: "NOT_OBSERVED" as const, evidence_revision: null,
};

/** The read fixture with the probe experiment on the snapshot: the experiment axis, the probe run linked, and optionally its recorded verification. */
function withExperiment(fixture: ReadFixture, verification: typeof AXIS | null): ReadFixture {
  const snapshot = fixture.snapshot as { axes: Record<string, unknown> };
  return {
    ...fixture,
    snapshot: { ...snapshot, axes: { ...snapshot.axes, run: { run_id: RUN_A, link_verified: true },
      experiment: { experiment_id: XPT, counts: { planned_nodes: 1, reused_nodes: 0, admitted_new_runs: 1, not_started_nodes: 0, skipped_nodes: 0 }, probe_allowance: { used: 1, limit: 3 },
        runtime: "REAL", ...(verification ? { full_verification: verification } : {}) } } } as never,
  };
}

describe("A3 W2D · the link names the search New Run opens on", () => {
  it("carries protocol, mode, schedule and profile verbatim (percent-encoded) and opens on Walk-forward; without one, Optimization as before", () => {
    const binding = { alpha_id: "a", alpha_version_id: "av_1", from_run_id: RUN_A };
    expect(fullVerificationHref(binding)).toBe(`/research/quantbt/runs/new?alpha=a&av=av_1&from=${RUN_A}&step=optimization`);
    expect(fullVerificationHref({ ...binding, protocol: { protocol: "advanced", mode: "mode_1_decay", schedule: "per_fold_causal", profile_id: "p10.x&y" } }))
      .toBe(`/research/quantbt/runs/new?alpha=a&av=av_1&from=${RUN_A}&protocol=advanced&mode=mode_1_decay&schedule=per_fold_causal&profile=p10.x%26y&step=windows`);
  });

  it("the offer names the first admitted search unless the person picked another; a fixed-only version names none", () => {
    const offer = fullVerificationOffer(WITH_SEARCH);
    expect(verificationTarget(offer, null)?.profile_id).toBe("p10.delta-signal-notional-wfo.v2");
    expect(verificationTarget(offer, "p10.delta-signal-notional-causal-inner.v1")?.schedule).toBe("per_fold_causal");
    expect(verificationTarget(offer, "p10.not-admitted")?.profile_id).toBe("p10.delta-signal-notional-wfo.v2");
    expect(fullVerificationNote(offer, "p10.delta-signal-notional-causal-inner.v1")).toContain("opens New Run on p10.delta-signal-notional-causal-inner.v1");
    expect(verificationTarget(fullVerificationOffer(FIXED), null)).toBeNull();
    expect(fullVerificationNote(fullVerificationOffer(FIXED))).not.toContain("opens New Run on");
    expect(verificationTarget({ state: "reading" }, null)).toBeNull();
  });

  it("05: the link carries the search the person picked among the admitted ones; nothing is posted", async () => {
    await openRead(withHubBinding(readFixture("available"), "delta-rsi-polynomial-alpha", "av_delta_rsi_polynomial_alpha_1_0_0"), WITH_SEARCH);
    const pop = openActions();
    const select = await waitFor(() => {
      const found = pop.querySelector("[data-full-verification-profile] select");
      expect(found).not.toBeNull();
      return found as HTMLSelectElement;
    });
    expect([...select.options].map((option) => option.value)).toEqual(["p10.delta-signal-notional-wfo.v2", "p10.delta-signal-notional-causal-inner.v1"]);
    fireEvent.change(select, { target: { value: "p10.delta-signal-notional-causal-inner.v1" } });
    fireEvent.click(within(pop).getByRole("button", { name: "Send to full verification" }));
    expect((await screen.findByTestId("landing")).textContent).toBe("new-run");
    expect(screen.getByTestId("landing-search").textContent).toBe(
      `?alpha=delta-rsi-polynomial-alpha&av=av_delta_rsi_polynomial_alpha_1_0_0&from=${RUN_A}&protocol=advanced&mode=mode_1_decay&schedule=per_fold_causal&profile=p10.delta-signal-notional-causal-inner.v1&step=windows`);
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });
});

describe("A3 W2D · the run handed back is recorded on the probe's experiment", () => {
  it("value path: one POST with the run, the probe run and the lane; the line appears only from the snapshot, never optimistically", async () => {
    verificationAnswer = { status: 201, body: { schema_version: "ai_native.full_verification_record.v1", replayed: false,
      verification: { ...AXIS, experiment_id: XPT, command_id: "cmd_eeeeeeeeeeeeeeeeeeee", alpha_version_id: "av_demo_1", recorded_by_actor_user_id: "usr_memory_a" } } };
    await openRead(withExperiment(withHubBinding(readFixture("available"), "alpha-demo", "av_demo_1"), null), FIXED, { pathname: READ, state: { returned_run_ref: RETURNED } });
    const offer = await waitFor(() => {
      const found = document.querySelector("[data-record-full-verification]");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(offer.textContent).toContain(`run ${RETURNED} · not recorded on experiment ${XPT} yet`);
    expect(document.querySelector("[data-full-verification]")).toBeNull();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
    await act(async () => { fireEvent.click(within(offer).getByRole("button", { name: "Record as full verification" })); });
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/full-verifications"))).toHaveLength(1));
    const post = calls.find((call) => call.url.includes("/full-verifications"))!;
    expect(post.url).toBe(`/api/v1/quantbt/ai-native/experiments/${XPT}/full-verifications`);
    const sent = JSON.parse(post.body!);
    expect(sent).toMatchObject({ run_id: RETURNED, parent_run_id: RUN_A, lane: "HISTORICAL" });
    expect(typeof sent.idempotency_key).toBe("string");
    expect(Object.keys(sent).sort()).toEqual(["idempotency_key", "lane", "parent_run_id", "run_id"]);
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(0); // recording is not pinning
    expect(document.querySelector("[data-full-verification]")).toBeNull(); // the snapshot (unchanged in this stub) has not named it yet
  });

  it("fault path: a refusal is said with its code and nothing is drawn as recorded", async () => {
    verificationAnswer = { status: 409, body: { error: { code: "FULL_VERIFICATION_NOT_A_CLONE", message: "That run is not a copy of the probe run." }, request_id: "req_w2d" } };
    await openRead(withExperiment(withHubBinding(readFixture("available"), "alpha-demo", "av_demo_1"), null), FIXED, { pathname: READ, state: { returned_run_ref: RETURNED } });
    const offer = await waitFor(() => document.querySelector("[data-record-full-verification]") as HTMLElement);
    await act(async () => { fireEvent.click(within(offer).getByRole("button", { name: "Record as full verification" })); });
    await waitFor(() => expect(document.querySelector("[data-full-verification-refusal]")?.textContent).toContain("FULL_VERIFICATION_NOT_A_CLONE"));
    expect(document.querySelector("[data-full-verification]")).toBeNull();
  });

  it("05 reads the recorded verification from the experiment axis, evidence typed (not read yet), and offers no second record", async () => {
    await openRead(withExperiment(withHubBinding(readFixture("available"), "alpha-demo", "av_demo_1"), AXIS), FIXED, { pathname: READ, state: { returned_run_ref: RETURNED } });
    const line = await waitFor(() => {
      const found = document.querySelector("[data-full-verification]");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(line.getAttribute("data-full-verification")).toBe("NOT_OBSERVED");
    expect(line.textContent).toContain(`run ${RETURNED} · CLONE_OF probe run ${RUN_A} · plan revision ${PLAN}`);
    expect(line.textContent).toContain("advanced × mode_1_decay × per_fold_causal (p10.delta-signal-notional-causal-inner.v1) · lane CURRENT_SOURCE");
    expect(line.textContent).toContain("evidence not read yet · a running run has none");
    expect(line.textContent).not.toMatch(/\b0\b|OOS edge|independent/);
    expect(document.querySelector("[data-record-full-verification]")).toBeNull();
  });
});

describe("A3 W2D · the line 05 and 06 draw", () => {
  it("says each evidence state in words with the receipt revision; no verification draws the typed absence it is given, else nothing", () => {
    expect(fullVerificationWords({ ...AXIS, evidence: "PENDING" })).toContain("evidence pending · the run has not published it yet");
    expect(fullVerificationWords({ ...AXIS, evidence: "AVAILABLE", evidence_revision: "p13r1_x" })).toContain("evidence read · revision p13r1_x");
    expect(fullVerificationWords({ ...AXIS, evidence: "UNAVAILABLE_IN_LANE" })).toContain("evidence not available in this lane");
    const { container, rerender } = render(<FullVerificationLine axis={undefined} none={`full verification · none recorded on experiment ${XPT}`} />);
    expect(container.querySelector('[data-full-verification="NONE"]')?.textContent).toBe(`full verification · none recorded on experiment ${XPT}`);
    rerender(<FullVerificationLine axis={undefined} />);
    expect(container.textContent).toBe("");
    rerender(<FullVerificationLine axis={{ ...AXIS, protocol: { ...AXIS.protocol, execution_profile_id: null } }} />);
    expect(container.textContent).toContain("advanced × mode_1_decay × per_fold_causal · lane CURRENT_SOURCE");
  });
});
