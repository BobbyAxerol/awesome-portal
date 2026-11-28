/**
 * A3 W2D (A3 §7.1–7.2) · New Run fills a linked declaration in one order: copy → protocol → recipe → span.
 *
 * UI_FIXTURE lane: canonical Atlas, registry, catalog and setup-options fixtures, the setup rebound to the copied run's
 * binding with typed advanced profiles beside the fixed one. The copied run's requested spec answers only after the
 * Atlas did, which is the order that let the copy overwrite the linked mode before (the two effects raced).
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RegistryListResponse } from "./alphaImportClient";
import type { AtlasDocument } from "./atlas";
import { NewRunRoute, emptyDraft } from "./NewRunRoute";
import { linkProtocolOf, linkedRecipe, protocolPatch, walkForwardSpanOf, PREFILL_ORDER } from "./newRunPrefill";
import { recipesFromSetup } from "./runRecipes";
import { serializeRequestedSpec, type RunDraft } from "./runDraft";
import { resetSetupRouteMemory, type SetupOptions } from "./setupClient";

vi.mock("../auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../auth/session")>();
  return { ...actual, useSession: () => ({ principal: { principalId: "usr_w2d" }, access: { kind: "unavailable", requestId: null } }) };
});

const ROOT = join(__dirname, "..", "..", "..", "..", "..");
const fixture = <T,>(name: string): T => JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures", name), "utf8")) as T;
const ATLAS_RESPONSE = fixture<{ atlas: AtlasDocument }>("research-foundation.atlas-current.valid.json");
const ATLAS = ATLAS_RESPONSE.atlas;
const REGISTRY = fixture<RegistryListResponse>("research-alpha-import.registry.valid.json");
const CATALOG = fixture<unknown>("research-preflight.dataset-catalog.valid.json");
const FIXED = fixture<SetupOptions>("research-run-setup-options.fixed.valid.json");
const ALPHA = REGISTRY.entries[0]!;
const FROM = "rrun_0000aaaa0000aaaa0000aaaa0000aaaa";
const CAUSAL = "p10.delta-signal-notional-causal-inner.v1";
const WFO = "p10.delta-signal-notional-wfo.v2";

/** The fixed answer rebound to the copied binding, with a global walk-forward and a causal-inner search enabled (A3-F inventory shape). */
function setupWith(maxSpanDays: number | null): SetupOptions {
  const fixed = FIXED.profiles[0]!;
  const advanced = { ...fixed, protocol: "advanced" as const, requested_spec_versions: ["research.requested-spec.v1", "research.requested-spec.v2"], trial_count: { min: 3, max: 3 },
    trial_default: 3, seed_policy: "OPTIONAL" as const, max_span_days: maxSpanDays, fold_bounds: { min: 2, max: 16 }, frequencies: ["weekly", "monthly"], window_modes: ["expanding", "rolling"],
    parameter_policy: "SEARCH_DECLARED_SPACE" as const };
  return {
    ...FIXED,
    context: { ...FIXED.context, alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id },
    profiles: [
      fixed,
      { ...advanced, profile_id: WFO },
      { ...advanced, profile_id: CAUSAL, optimization_schedule: "per_fold_causal", trial_scope: "PER_OUTER_FOLD_STUDY", max_total_trials: 48, inner_validation: "ADMITTED",
        inner_constraints: { frequencies: ["weekly"], window_modes: ["rolling", "expanding"], folds: { min: 2, max: 8 }, train_window: null } },
    ] as SetupOptions["profiles"],
    engine_options: FIXED.engine_options
      ? { ...FIXED.engine_options, optimization_pairs: FIXED.engine_options.optimization_pairs.map((pair) => pair.optimization_mode === "mode_1_decay" && pair.optimization_schedule === "per_fold_causal"
        ? { ...pair, state: "ENABLED" as const, reason_code: null, profile_ids: [CAUSAL] } : pair) }
      : FIXED.engine_options,
  } as SetupOptions;
}

/** The probe run New Run copies: a fixed three-window run of the registry's version on the setup's data. */
function copied(windows: RunDraft["windows"]) {
  const draft: RunDraft = {
    ...emptyDraft(), alphaId: ALPHA.alpha_id, alphaVersionId: ALPHA.alpha_version_id, strategyId: ALPHA.strategy_id ?? ALPHA.alpha_id, datasetId: "crypto-binance-1m", symbol: "BTCUSDT",
    timeframe: "1h", windows, optimizationMode: "mode_1_decay", optimizationSchedule: "global", optunaTrials: "1", engineReleaseId: ATLAS.current_release.release_id, configDigest: "sha256:cfg",
  };
  return { schema_version: "research.run-requested-spec.v1", run_id: FROM, requested_spec: serializeRequestedSpec(draft), requested_spec_digest: "sha256:" + "a".repeat(64),
    alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, execution_profile_id: "p04.fixed-qualification.v1", created_at_utc_ms: 1790000000000,
    clone: { intent_kind: "NEW", requires_fresh_preflight: true } };
}
const CONTIGUOUS: RunDraft["windows"] = {
  is: { start: "2026-06-01T00:00", endExclusive: "2026-06-08T00:00" },
  oos: { start: "2026-06-08T00:00", endExclusive: "2026-06-15T00:00" },
  holdout: { start: "2026-06-15T00:00", endExclusive: "2026-06-17T00:00" },
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Atlas, registry and catalog answer at once; the copied run only when `release()` is called (after the Atlas has landed). */
function serve(options: { setup: SetupOptions; windows?: RunDraft["windows"] }) {
  let release: () => void = () => undefined;
  const copyGate = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET" && url.pathname === "/api/v1/research/quantbt/atlas") return json(ATLAS_RESPONSE);
    if (method === "GET" && url.pathname === "/api/v1/research/alphas") return json(REGISTRY);
    if (method === "GET" && url.pathname === "/api/v1/research/datasets") return json(CATALOG);
    if (method === "GET" && url.pathname.endsWith("/requested-spec")) {
      await copyGate;
      return json(copied(options.windows ?? CONTIGUOUS));
    }
    if (method === "GET" && url.pathname === "/api/v1/research/runs/setup-options") return json(options.setup);
    return json({ error: { code: "RESEARCH_NOT_FOUND", message: "not found" }, request_id: "req_w2d" }, 404);
  }));
  return { release: () => release() };
}

const wait = async (ms: number) => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); };

async function open(link: string, options: { setup: SetupOptions; windows?: RunDraft["windows"] }) {
  const gate = serve(options);
  render(<MemoryRouter initialEntries={[link]}><NewRunRoute /></MemoryRouter>);
  await waitFor(() => expect(document.querySelector("[data-screen=new-run]")).not.toBeNull());
  await wait(40); // the Atlas, registry and catalog land first
  gate.release();
  await wait(60);
  await wait(400); // the setup read settles (RUN_SETUP_SETTLE_MS) and the stages walk
  await wait(60);
}

const link = (named: { protocol?: string; mode: string; schedule: string; profile?: string }) =>
  `/research/quantbt/runs/new?${new URLSearchParams({ alpha: ALPHA.alpha_id, av: ALPHA.alpha_version_id, from: FROM, ...(named.protocol ? { protocol: named.protocol } : {}),
    mode: named.mode, schedule: named.schedule, ...(named.profile ? { profile: named.profile } : {}), step: "windows" }).toString()}`;
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => { window.sessionStorage.clear(); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetSetupRouteMemory();
});

describe("A3 W2D · one prefill order (pure)", () => {
  it("names the order once, and reads only what the link names", () => {
    expect(PREFILL_ORDER).toEqual(["copy", "protocol", "recipe", "span", "done"]);
    expect(linkProtocolOf("?from=r&step=windows")).toBeNull();
    expect(linkProtocolOf("?protocol=walk&mode=mode_1_decay")).toEqual({ protocol: null, mode: "mode_1_decay", schedule: null, profileId: null });
    expect(protocolPatch({ protocol: "advanced", mode: "mode_99", schedule: "global", profileId: null }, ATLAS)).toEqual({ protocol: "advanced" });
    expect(protocolPatch({ protocol: null, mode: "mode_2_sbb", schedule: "per_fold_causal", profileId: null }, ATLAS)).toEqual({ optimizationMode: "mode_2_sbb", optimizationSchedule: "global" });
    const recipes = recipesFromSetup(setupWith(92));
    const named = { protocol: "advanced" as const, mode: "mode_1_decay", schedule: "per_fold_causal", profileId: CAUSAL };
    expect(linkedRecipe(recipes, named, { protocol: "advanced", optimizationMode: "mode_1_decay", optimizationSchedule: "per_fold_causal" })?.id).toBe(CAUSAL);
    expect(linkedRecipe(recipes, named, { protocol: "advanced", optimizationMode: "mode_4_is_only_robust", optimizationSchedule: "per_fold_causal" })).toBeNull();
  });

  it("derives the span from contiguous IS/OOS within the recipe ceiling, keeps the holdout out, and never invents one", () => {
    const base = { protocol: "advanced" as const, windows: CONTIGUOUS, walkForward: emptyDraft().walkForward };
    const derived = walkForwardSpanOf(base, 92);
    expect(derived).toMatchObject({ kind: "derived", walkForward: { start: "2026-06-01T00:00", endExclusive: "2026-06-15T00:00", splitMode: "2026-06-08T00:00" } });
    expect(derived.kind === "derived" && derived.note).toContain("holdout 2026-06-15T00:00 → 2026-06-17T00:00 stays outside the analysis");
    expect(walkForwardSpanOf(base, 7)).toEqual({ kind: "needed", reason: "IS start → OOS end is 14 days, over the recipe's span ≤ 7 days" });
    expect(walkForwardSpanOf({ ...base, windows: { ...CONTIGUOUS, oos: { start: "2026-06-09T00:00", endExclusive: "2026-06-15T00:00" } } }, null).kind).toBe("needed");
    expect(walkForwardSpanOf({ ...base, windows: emptyDraft().windows }, null)).toEqual({ kind: "needed", reason: "the copied run declares no complete IS and OOS windows" });
    expect(walkForwardSpanOf({ ...base, protocol: "three_window_decay" }, null)).toEqual({ kind: "kept" });
    const declared = { ...base, walkForward: { ...base.walkForward, start: "2026-05-01T00:00", endExclusive: "2026-07-01T00:00", splitMode: "2026-06-01T00:00" } };
    expect(walkForwardSpanOf(declared, 92)).toEqual({ kind: "kept" });
  });
});

describe("A3 W2D · the link from 05 over a copied three-window run", () => {
  it("value path: the copy lands after the Atlas and the linked causal search still arrives selected, with its trials and a derived span", async () => {
    await open(link({ protocol: "advanced", mode: "mode_1_decay", schedule: "per_fold_causal", profile: CAUSAL }), { setup: setupWith(92) });
    expect(document.querySelector(`[data-recipe="${CAUSAL}"]`)?.getAttribute("data-selected")).toBe("true");
    expect(document.querySelector("[data-linked-protocol-refused]")).toBeNull();
    expect(input("Analysis start").value).toBe("2026-06-01");
    expect(input("Analysis end exclusive").value).toBe("2026-06-15");
    expect(input("First OOS instant").value).toBe("2026-06-08");
    expect(document.querySelector("[data-walk-forward-derived]")?.textContent).toContain("first OOS instant 2026-06-08T00:00 (OOS start)");
    expect(document.querySelector("[data-walk-forward-derived]")?.textContent).toContain("stays outside the analysis");
    // The copy is still the copy: lineage CLONE_OF stays named on the banner of the copied run.
    expect(document.body.textContent).toContain(FROM.slice(0, 12));
  });

  it("the global walk-forward named by the link is the one selected (the profile id decides between twins)", async () => {
    await open(link({ protocol: "advanced", mode: "mode_1_decay", schedule: "global", profile: WFO }), { setup: setupWith(92) });
    expect(document.querySelector(`[data-recipe="${WFO}"]`)?.getAttribute("data-selected")).toBe("true");
    expect(document.querySelector(`[data-recipe="${CAUSAL}"]`)?.getAttribute("data-selected")).toBe("false");
  });

  it("fault path: a pair the cell does not admit is placed and refused with the native reason; Run stays off", async () => {
    await open(link({ protocol: "advanced", mode: "mode_4_is_only_robust", schedule: "per_fold_causal" }), { setup: setupWith(92) });
    const refused = document.querySelector("[data-linked-protocol-refused]");
    expect(refused?.textContent).toContain("advanced × mode_4_is_only_robust × per_fold_causal");
    expect(refused?.textContent).toContain("PROFILE_NOT_OPENED");
    expect(document.querySelector("[data-recipe][data-selected=true]")).toBeNull();
  });

  it("asks for the span, with the reason, when the recipe ceiling does not admit the copy's IS → OOS span", async () => {
    await open(link({ protocol: "advanced", mode: "mode_1_decay", schedule: "per_fold_causal", profile: CAUSAL }), { setup: setupWith(7) });
    expect(document.querySelector("[data-walk-forward-span-needed]")?.textContent).toContain("over the recipe's span ≤ 7 days");
    expect(document.querySelector("[data-walk-forward-span-needed]")?.textContent).toContain("enter Analysis start, Analysis end exclusive and First OOS instant");
    expect(input("Analysis start").value).toBe("");
    expect(input("First OOS instant").value).toBe("");
  });

  it("asks for the span when the copy's IS and OOS are not contiguous (no single first OOS instant is invented)", async () => {
    const gap = { ...CONTIGUOUS, oos: { start: "2026-06-09T00:00", endExclusive: "2026-06-15T00:00" } };
    await open(link({ protocol: "advanced", mode: "mode_1_decay", schedule: "per_fold_causal", profile: CAUSAL }), { setup: setupWith(92), windows: gap });
    expect(document.querySelector("[data-walk-forward-span-needed]")?.textContent).toContain("does not end where its OOS starts");
    expect(input("First OOS instant").value).toBe("");
  });
});
