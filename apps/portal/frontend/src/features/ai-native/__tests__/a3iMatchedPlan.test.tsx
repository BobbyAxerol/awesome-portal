/**
 * A3-I · QF-03-16 · 03 `Align and re-check` (matched plan) (reopens
 * DX-P4A-15 / DX-400; spec 03 §5, ACTION_TRACEABILITY 03-recover·8).
 *
 * The session's head plan is a probe the compiler marked CONFOUNDED. The
 * card lists what differs and what stays the same, the person chooses which
 * probe inputs to align, the values come from the baseline run's requested
 * spec, one plan revision is compiled on the same experiment (CAS on the
 * head) and 04 opens on it; nothing is approved here. When the head moved,
 * the same click checks the head first.
 * [UI_FIXTURE lane: fetch stubs] — fixture evidence, never a real-lane receipt.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import type { AiNativePlanRevision, AiNativeProbeSpec, SessionSnapshot } from "../api/types";
import { refinePath, verifyPath } from "../routes";
import { MATCHED_LABEL, MATCHED_NOT_OFFERED, MATCHED_STAYS } from "../state/matchedPlan";
import { DFT, DR, json, listPage, marketBinding, barsPage, MKT, pathAFixture, previewList, r3ParityList, r3Snapshot, r3Sources, r3Validation, s5ReadyPlan, S5_PL, S5_XPT, session, SID } from "./fixtures";

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
const API = "/api/v1/quantbt/ai-native";
const BASELINE = "rrun_baselineaaaaaaaaaaaa";
const NEXT_PL = "pl_matchedaaaaaaaaaaaaaa";
const WAIT = { timeout: 3000 };
const posts = (fragment: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(fragment));

/** A4-C (QF-03-16 sizing): the head pins a weight 1.5 against the baseline's 1, on a run whose route params and seed differ too. */
let sizingCase = false;

/** The head plan: the ready probe, compared with BASELINE and CONFOUNDED on the data binding, the windows and the route. */
function confoundedPlan(): AiNativePlanRevision {
  const plan = s5ReadyPlan();
  if (sizingCase) {
    const spec = plan.spec as AiNativeProbeSpec;
    return {
      ...plan,
      spec: { ...spec, baseline_run_id: BASELINE, pins: { ...spec.pins, weight: { decimal: "1.5" } } },
      comparability_absence_reason: null,
      comparability: {
        status: "CONFOUNDED", baseline_run_id: BASELINE, same_axes: ["data.dataset_id"],
        intended_differences: ["alpha_binding", "parameter_space_overrides.weight"], uncontrolled_differences: ["random_seed", "route_params"],
        missing_axes: [], interpretation_limits: ["one trial"],
      },
    };
  }
  return {
    ...plan,
    spec: { ...(plan.spec as AiNativeProbeSpec), baseline_run_id: BASELINE },
    comparability_absence_reason: null,
    comparability: {
      status: "CONFOUNDED",
      baseline_run_id: BASELINE,
      same_axes: ["data.symbol", "data.timeframe", "random_seed"],
      intended_differences: ["alpha_binding"],
      uncontrolled_differences: ["data.dataset_id", "windows.is", "windows.oos", "windows.holdout", "execution_route"],
      missing_axes: [],
      interpretation_limits: ["one trial"],
    },
  };
}

/** The baseline run's requested spec as Research publishes it. */
const BASELINE_SPEC = {
  schema_version: "research.run-requested-spec.v1",
  run_id: BASELINE,
  requested_spec: {
    data: { dataset_id: "crypto-binance-1h", symbol: "BTCUSDT", timeframe: "1h" },
    windows: { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-05-08T00:00:00Z" }, oos: { start: "2026-05-08T00:00:00Z", end_exclusive: "2026-05-15T00:00:00Z" }, holdout: { start: "2026-05-15T00:00:00Z", end_exclusive: "2026-05-17T00:00:00Z" } },
    random_seed: 7,
  },
  requested_spec_digest: "a".repeat(64),
  alpha_id: "a_sample_imported_rsi",
  alpha_version_id: "av_sample_imported_rsi_0_9_0",
  execution_profile_id: "p17.imported-signal-notional.v1",
  created_at_utc_ms: 1,
  clone: { intent_kind: "NEW", requires_fresh_preflight: true },
};

function withPlan(snapshot: SessionSnapshot, prepare = true): SessionSnapshot {
  const plan = confoundedPlan();
  const rows = snapshot.available_actions.filter((row) => row.action_id !== "experiments.prepare");
  return {
    ...snapshot,
    axes: { ...snapshot.axes, plan: { experiment_id: plan.experiment_id, plan_revision_id: plan.plan_revision_id, seq: plan.seq, compilation_status: plan.compilation_status, derived: "CURRENT" } },
    available_actions: prepare
      ? [...rows, { action_id: "experiments.prepare", target_ref: plan.experiment_id, context_revision: 1, enabled: true, reason_code: "AI_NATIVE_REASON_NONE", required_inputs: [], approval_requirement: "NONE", effect_class: "PREPARE_EXPERIMENT", cost_summary: null, navigation_target: null }]
      : rows,
  };
}

interface Server {
  snapshot: SessionSnapshot;
  validations: Record<string, ReturnType<typeof r3Validation>>;
  compile: () => Response;
  prepare: boolean;
}
let server: Server;

function serve(patch: Partial<Server> & { axis?: Parameters<typeof r3Snapshot>[0] } = {}) {
  calls = [];
  const prepare = patch.prepare ?? true;
  server = {
    snapshot: withPlan(r3Snapshot(patch.axis ?? "NOT_CHECKED"), prepare),
    validations: {},
    compile: () => json(201, { ...confoundedPlan(), plan_revision_id: NEXT_PL, seq: 3, comparability: { ...confoundedPlan().comparability!, uncontrolled_differences: ["execution_route"] } }),
    prepare,
    ...patch,
  };
  const applied = pathAFixture("applied");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      if (url.includes("/snapshot")) return json(200, server.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
      if (url === `${API}/experiments/${S5_XPT}/plans` && method === "POST") return server.compile();
      if (url === `${API}/plans/${S5_PL}`) return json(200, confoundedPlan());
      if (url.startsWith(`/api/v1/research/runs/${BASELINE}/requested-spec`)) {
        return json(200, sizingCase
          ? { ...BASELINE_SPEC, requested_spec: { ...BASELINE_SPEC.requested_spec, random_seed: 8, route_params: { scale: "1.0" },
            parameter_space_overrides: [{ name: "entry_z", kind: "pin", value: 1.5 }, { name: "rsi_length", kind: "pin", value: 14 }, { name: "weight", kind: "pin", value: 1 }] } }
          : BASELINE_SPEC);
      }
      if (url === `${API}/authoring/validations` && method === "POST") {
        const record = r3Validation("PASS");
        server.validations[record.validation_id] = record;
        server.snapshot = withPlan(r3Snapshot("PASS", { validationId: record.validation_id }), server.prepare);
        return json(201, record);
      }
      if (url.startsWith(`${API}/authoring/validations/`)) {
        const id = decodeURIComponent(url.slice(`${API}/authoring/validations/`.length));
        return server.validations[id] ? json(200, server.validations[id]) : json(404, { error: { code: "AI_NATIVE_NOT_READABLE", message: "not readable" }, request_id: "r1" });
      }
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, barsPage());
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, marketBinding());
      if (url.startsWith(`${API}/authoring/sources`)) return json(200, r3Sources([applied.draft]));
      if (url.startsWith(`${API}/previews/`)) {
        const id = decodeURIComponent(url.slice(`${API}/previews/`.length).split("?")[0]);
        const doc = applied.previews.find((item) => item.preview_id === id);
        return doc ? json(200, doc, { ETag: doc.etag }) : json(404, { error: { code: "PREVIEW_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/drafts/${DFT}/previews`)) return url.includes("mode=REFACTOR_PARITY") ? json(200, r3ParityList([])) : json(200, applied.list ?? previewList([], null, null));
      if (url.startsWith(`${API}/drafts/${DFT}/revisions/`)) {
        const id = decodeURIComponent(url.slice(`${API}/drafts/${DFT}/revisions/`.length));
        const doc = applied.revisions.find((item) => item.revision_id === id);
        return doc ? json(200, doc) : json(404, { error: { code: "DRAFT_NOT_READABLE", message: "x" }, request_id: "r" });
      }
      if (url.startsWith(`${API}/drafts/${DFT}`)) return json(200, applied.draft, { ETag: applied.draft.etag });
      return json(200, listPage([session()]));
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[refinePath(SID)]}>
        <Where />
        <Routes>
          <Route path="/research/quantbt/ai-native/verify/*" element={<div data-testid="landing">verify</div>} />
          <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function Where() {
  const location = useLocation();
  return <div data-testid="where" data-state={JSON.stringify(location.state ?? null)}>{location.pathname}</div>;
}
const where = () => screen.getByTestId("where").textContent ?? "";
const card = () => document.querySelector("[data-card='confounded']") as HTMLElement | null;
const go = () => document.querySelector("[data-matched-go]") as HTMLButtonElement;

beforeEach(() => {
  sizingCase = false;
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("A3-I · QF-03-16 Align and re-check prepares the matched plan", () => {
  it("lists differs / same / what stays, compiles one revision with the chosen inputs from the baseline's requested spec, opens 04; nothing is approved", async () => {
    serve();
    await waitFor(() => expect(card()).not.toBeNull(), WAIT);
    const shown = card() as HTMLElement;
    expect(shown.textContent).toContain(`baseline ${BASELINE}`);
    expect(shown.querySelector("[data-confounded-differs]")?.textContent).toContain("data.dataset_id");
    expect(shown.querySelector("[data-confounded-same]")?.textContent).toContain("random_seed");
    expect(shown.querySelector("[data-confounded-stays]")?.textContent).toBe(`execution_route · ${MATCHED_STAYS}`);
    expect(shown.querySelector("[data-align-group='random_seed']")).toBeNull(); // the seed already matches
    await waitFor(() => expect(go().disabled).toBe(false), WAIT);
    expect(shown.textContent).toContain("crypto-binance-1h · BTCUSDT · 1h");

    /* The person keeps the data binding and the windows chosen (both are, by default). */
    await act(async () => {
      fireEvent.click(go());
    });
    await waitFor(() => expect(posts(`/experiments/${S5_XPT}/plans`)).toHaveLength(1), WAIT);
    const sent = posts(`/experiments/${S5_XPT}/plans`)[0].body as { expected_head_plan_revision_id: string; spec: AiNativeProbeSpec };
    expect(sent.expected_head_plan_revision_id).toBe(S5_PL);
    expect(sent.spec.data).toEqual(BASELINE_SPEC.requested_spec.data);
    expect(sent.spec.windows).toEqual(BASELINE_SPEC.requested_spec.windows);
    expect(sent.spec.source).toEqual((s5ReadyPlan().spec as AiNativeProbeSpec).source); // the candidate stays the plan's own source
    expect(sent.spec.pins).toEqual((s5ReadyPlan().spec as AiNativeProbeSpec).pins);
    expect(sent.spec.baseline_run_id).toBe(BASELINE);
    await waitFor(() => expect(where()).toBe(verifyPath(SID)), WAIT);
    expect(JSON.parse(screen.getByTestId("where").getAttribute("data-state") ?? "null")).toEqual({ experiment_id: S5_XPT });
    expect(posts("/approvals")).toHaveLength(0);
    expect(posts("/authoring/validations")).toHaveLength(0); // the head did not move: no re-check
  });

  it("an unchosen input stays the plan's own value; none chosen disables the click with its reason", async () => {
    serve();
    await waitFor(() => expect(go().disabled).toBe(false), WAIT);
    fireEvent.click(document.querySelector("[data-align-group='windows']") as HTMLInputElement);
    await act(async () => {
      fireEvent.click(go());
    });
    await waitFor(() => expect(posts(`/experiments/${S5_XPT}/plans`)).toHaveLength(1), WAIT);
    const sent = posts(`/experiments/${S5_XPT}/plans`)[0].body as { spec: AiNativeProbeSpec };
    expect(sent.spec.data).toEqual(BASELINE_SPEC.requested_spec.data);
    expect(sent.spec.windows).toEqual((s5ReadyPlan().spec as AiNativeProbeSpec).windows);
  });

  it("when the head moved, the same click checks the head first, then compiles; the recover card draws no second Align", async () => {
    serve({ axis: "STALE" });
    await waitFor(() => expect(card()).not.toBeNull(), WAIT);
    const recover = await waitFor(() => {
      const element = document.querySelector("[data-refine-card='recover']");
      if (!element) throw new Error("no recover card");
      return element as HTMLElement;
    }, WAIT);
    expect(within(recover).queryByRole("button", { name: MATCHED_LABEL })).toBeNull();
    await waitFor(() => expect(go().disabled).toBe(false), WAIT);
    await act(async () => {
      fireEvent.click(go());
    });
    await waitFor(() => expect(posts(`/experiments/${S5_XPT}/plans`)).toHaveLength(1), WAIT);
    const order = calls.filter((call) => call.method === "POST").map((call) => call.url);
    expect(order.indexOf(`${API}/authoring/validations`)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(`${API}/authoring/validations`)).toBeLessThan(order.indexOf(`${API}/experiments/${S5_XPT}/plans`));
    expect(posts("/authoring/validations")[0].body).toMatchObject({ draft_id: DFT, revision_id: DR(2) });
  });

  it("without experiments.prepare the click is disabled with its reason; a refused compile stays on 03 with its code", async () => {
    serve({ prepare: false });
    await waitFor(() => expect(document.querySelector("[data-matched-reason]")?.textContent).toBe(`${MATCHED_LABEL} · ${MATCHED_NOT_OFFERED}`), WAIT);
    expect(go().disabled).toBe(true);
    fireEvent.click(go());
    expect(posts("/plans")).toHaveLength(0);
    cleanup();
    vi.unstubAllGlobals();

    serve({ compile: () => json(409, { error: { code: "PLAN_HEAD_CONFLICT", message: "x" }, request_id: "r1" }) });
    await waitFor(() => expect(go().disabled).toBe(false), WAIT);
    await act(async () => {
      fireEvent.click(go());
    });
    await waitFor(() => expect(document.querySelector("[data-matched-refusal]")?.textContent).toContain("PLAN_HEAD_CONFLICT"), WAIT);
    expect(where()).toBe(refinePath(SID));
    expect(posts("/approvals")).toHaveLength(0);
  });

  it("A4-C: a sizing pin is a probe input: offered unchecked as the tested variable, aligned on the baseline's row when chosen; the route stays", async () => {
    sizingCase = true;
    serve();
    await waitFor(() => expect(card()).not.toBeNull(), WAIT);
    const shown = card() as HTMLElement;
    const pins = await waitFor(() => {
      const box = shown.querySelector("[data-align-group='pins']") as HTMLInputElement | null;
      if (!box) throw new Error("no pins group");
      return box;
    }, WAIT);
    expect(pins.checked).toBe(false);
    expect(shown.querySelector("[data-align-group='random_seed']")).not.toBeNull();
    await waitFor(() => expect(shown.querySelector("[data-align-groups]")?.textContent).toContain("pins · weight 1 (here 1.5)"), WAIT);
    expect(shown.querySelector("[data-stays-reason='ROUTE']")?.textContent).toBe(`route_params · ${MATCHED_STAYS}`);
    expect(shown.querySelector("[data-stays-reason='FIXED']")).toBeNull(); // no contract read of these bytes: the compiler decides
    fireEvent.click(pins);
    await waitFor(() => expect(go().disabled).toBe(false), WAIT);
    await act(async () => {
      fireEvent.click(go());
    });
    await waitFor(() => expect(posts(`/experiments/${S5_XPT}/plans`)).toHaveLength(1), WAIT);
    const sent = posts(`/experiments/${S5_XPT}/plans`)[0].body as { spec: AiNativeProbeSpec };
    expect(sent.spec.pins).toEqual({ ...(s5ReadyPlan().spec as AiNativeProbeSpec).pins, weight: 1 });
    expect(sent.spec.random_seed).toBe(8);
    expect(posts("/approvals")).toHaveLength(0);
  });
});
