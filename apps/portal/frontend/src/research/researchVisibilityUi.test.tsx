import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RegistryEntry, RegistryListResponse } from "./alphaImportClient";
import type { AtlasDocument } from "./atlas";
import { AlphaProfilesPicker, pickBestCompletedRun, primaryVersionIdFor } from "./AlphaProfilesPicker";
import { NewRunRoute } from "./NewRunRoute";
import { RunAttributionBar } from "./RunAttributionBar";
import { RunLibrary, openTarget } from "./RunLibrary";
import { listQueryString, type Availability, type RunLibraryItem, type RunLibraryResponse } from "./runLibraryClient";
import { researchState } from "./state";
import { filtersFromSearch, searchFromFilters, type LibraryFilters } from "./useRunLibrary";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => window.sessionStorage.clear());

const ROOT = join(__dirname, "..", "..", "..", "..", "..");
const fixture = <T,>(name: string): T =>
  JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures", name), "utf8")) as T;
const REGISTRY = fixture<RegistryListResponse>("research-alpha-import.registry.valid.json");
const ATLAS_RESPONSE = fixture<{ atlas: AtlasDocument }>("research-foundation.atlas-current.valid.json");
const CATALOG = fixture<unknown>("research-preflight.dataset-catalog.valid.json");
const BASE_ENTRY = REGISTRY.entries[0]!;

const AVAILABLE: Availability = { state: "AVAILABLE", reason_code: null };
const NOT_PUBLISHED: Availability = { state: "NOT_PUBLISHED", reason_code: "SOURCE_DID_NOT_PUBLISH_METRIC" };

function makeRunItem(overrides: Partial<RunLibraryItem> = {}): RunLibraryItem {
  return {
    run_id: "rrun_01",
    display_label: "R-WFO-001",
    attempt_id: null,
    source_kind: "RESEARCH_DURABLE",
    row_kind: "LOGICAL_RUN",
    relationship: { kind: "PRIMARY", logical_run_key: "lrk_1", parent_run_id: null, technical_retry_count: 0 },
    status: "COMPLETED",
    mode: { display: "mode_1_decay · global", key: "mode_1_decay", schedule: "global", protocol: "three_window_decay", availability: AVAILABLE },
    strategy_id: { value: "alpha_q130", availability: AVAILABLE },
    binding: {
      alpha_id: "alpha-q130",
      alpha_name: "Alpha Q130",
      alpha_version_id: "av_primary",
      av: "v2.0",
      digest: "a".repeat(64),
    },
    binding_availability: AVAILABLE,
    rc: null,
    rc_availability: { state: "NOT_PUBLISHED", reason_code: "P21_NO_PERSISTED_RELEASE_CANDIDATE" },
    status_basis: { kind: "DURABLE_LIFECYCLE", availability: AVAILABLE },
    evidence_revision: null,
    instrument: { display: "BTCUSDT · 1h", availability: AVAILABLE },
    created_at_utc_ms: 1789836572000,
    certificate: { grade: "A", availability: AVAILABLE },
    claim: { state: "ISSUED", text: "Verified OOS", availability: AVAILABLE },
    stages: [
      { key: "S1", state: "done", tip: "Split done", tooltip_source: "SOURCE_VERBATIM", availability: AVAILABLE },
      { key: "S2", state: "done", tip: "Search done", tooltip_source: "SOURCE_VERBATIM", availability: AVAILABLE },
      { key: "S3", state: "done", tip: "Freeze done", tooltip_source: "SOURCE_VERBATIM", availability: AVAILABLE },
      { key: "S4", state: "pend", tip: null, tooltip_source: "NOT_PUBLISHED", availability: NOT_PUBLISHED },
      { key: "S5", state: "pend", tip: null, tooltip_source: "NOT_PUBLISHED", availability: NOT_PUBLISHED },
    ],
    stats: [
      { key: "oos_sharpe", label: "OOS sharpe", role: "OOS_SHARPE", value: "1.82", tone: "DEFAULT", availability: AVAILABLE, scope: "OOS", definition_id: null },
      { key: "decay", label: "Δ decay", role: "DECAY", value: "0.12", tone: "DEFAULT", availability: AVAILABLE, scope: "OOS", definition_id: null },
      { key: "trades", label: "trades", role: "TRADE_COUNT", value: "120", tone: "DEFAULT", availability: AVAILABLE, scope: "CHILD_TAPE", definition_id: null },
    ],
    superseded_note: null,
    comparison: { key: "BTCUSDT·1h", availability: AVAILABLE },
    sparkline: { kind: "oos_equity", availability: AVAILABLE },
    source_updated_at_utc_ms: 1789836582000,
    workspace_id: "ws_other",
    workspace_name: "Claude Research",
    created_by: { user_id: "usr_claude", username: "claude-v13-admin", display_name: "Claude V13 Admin" },
    ...overrides,
  };
}

function makeResponse(items: RunLibraryItem[]): RunLibraryResponse {
  return {
    schema_version: "research.run-library.v1",
    read_authority: "PORTAL_PERSISTED_RESEARCH",
    items,
    page: { limit: 50, total_rows: items.length, filtered_rows: items.length, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
    counters: { logical_runs: items.length, worker_children: 0, technical_retries: 0, legacy_metadata_rows: 0 },
    status_counts: { COMPLETED: items.length, RUNNING: 0, FAILED: 0, QUEUED: 0, DRAFT: 0, CANCELLED: 0, RECOVERY_REQUIRED: 0 },
    claim_ledger: { issued: items.length, not_issued: 0, pending_source: 0, failed: 0, cancelled_before_source: 0, legacy_metadata_only: 0 },
    filter_catalog: {
      alphas: [{ alpha_id: "alpha-q130", alpha_name: "Alpha Q130" }],
      modes: [{ key: "mode_1_decay", display: "mode_1_decay" }],
      scratch_available: false,
    },
    scope: "all",
    available_owners: [
      { user_id: "usr_bobby", username: "bobby", display_name: "Bobby" },
      { user_id: "usr_claude", username: "claude-v13-admin", display_name: "Claude V13 Admin" },
    ],
    as_of_utc_ms: 1789836590000,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Research Cross-Workspace Attribution & Profiles UI", () => {
  it("RunAttributionBar renders owner, workspace, submitted timestamp, and owner filter link; hides gracefully on 404", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("rrun_found/attribution")) {
        return json({
          schema_version: "research.run-attribution.v1",
          run_id: "rrun_found",
          workspace_id: "ws_other",
          workspace_name: "Claude Workspace",
          alpha_id: "alpha-q130",
          alpha_version_id: "av_primary",
          created_by: { user_id: "usr_claude", username: "claude-v13-admin", display_name: "Claude V13 Admin" },
          submitted_at_utc_ms: 1789836572000,
        });
      }
      return json({ error: { code: "RESEARCH_RUN_LIBRARY_NOT_FOUND", message: "Not found." } }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender, container } = render(
      <MemoryRouter>
        <RunAttributionBar runId="rrun_found" workspaceId="ws_other" compact />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(container.querySelector("[data-run-attribution-bar]")).not.toBeNull();
    });
    expect(container.querySelector("[data-attribution-owner]")?.textContent).toContain("@claude-v13-admin (Claude V13 Admin)");
    expect(container.querySelector("[data-attribution-workspace]")?.textContent).toContain("Claude Workspace");
    const link = container.querySelector("[data-attribution-owner-link]") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/research/quantbt/runs?owner=claude-v13-admin");
    expect(container.querySelector("[data-run-attribution-bar]")?.className).not.toContain("no-print");

    rerender(
      <MemoryRouter>
        <RunAttributionBar runId="rrun_missing" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    expect(container.querySelector("[data-run-attribution-bar]")).toBeNull();
  });

  it("RunLibrary & useRunLibrary round-trip scope and owner filters, render attribution chips, and preserve workspace_id in card links", () => {
    expect(listQueryString({ scope: "all", owner: ["claude-v13-admin"], status: ["COMPLETED"] })).toBe(
      "?scope=all&owner=claude-v13-admin&status=COMPLETED&limit=50",
    );
    expect(listQueryString({ scope: "all", ids: ["rrun_1"] })).toBe("?scope=all&ids=rrun_1");

    const defaultFilters = filtersFromSearch("");
    expect(defaultFilters.owner).toBeUndefined();
    expect(defaultFilters.scope).toBeUndefined();
    expect(searchFromFilters(defaultFilters)).toBe("");

    const parsed = filtersFromSearch("?scope=workspace&owner=bobby,claude-v13-admin");
    expect(parsed.scope).toBe("workspace");
    expect(parsed.owner).toEqual(["bobby", "claude-v13-admin"]);
    expect(searchFromFilters(parsed)).toBe("?scope=workspace&owner=bobby%2Cclaude-v13-admin");

    const runItem = makeRunItem();
    expect(openTarget(runItem).to).toBe("/research/quantbt/runs/rrun_01/evidence?workspace_id=ws_other");

    const onFilters = vi.fn<(next: LibraryFilters) => void>();
    render(
      <MemoryRouter>
        <RunLibrary
          filters={{ q: "", status: [], mode: [], alpha: [], owner: [], group: false, sel: [] }}
          onFilters={onFilters}
          onToggleSel={vi.fn()}
          response={makeResponse([runItem])}
          items={[runItem]}
          state={researchState({ kind: "ok", rowCount: 1 })}
          sparklines={new Map()}
          onVisible={vi.fn()}
          onLoadNext={vi.fn()}
          onLoadPrevious={vi.fn()}
        />
      </MemoryRouter>,
    );

    const cardOwner = document.querySelector("[data-run-owner='claude-v13-admin']");
    expect(cardOwner?.textContent).toContain("@claude-v13-admin · Claude Research");

    const stageLink = document.querySelector("[data-stage-link='S1']") as HTMLAnchorElement;
    expect(stageLink.getAttribute("href")).toContain("workspace_id=ws_other");

    fireEvent.click(screen.getByRole("button", { name: "my workspace" }));
    expect(onFilters).toHaveBeenCalledWith(expect.objectContaining({ scope: "workspace" }));

    fireEvent.click(screen.getByRole("button", { name: "@bobby" }));
    expect(onFilters).toHaveBeenCalledWith(expect.objectContaining({ owner: ["bobby"] }));
  });

  it("AlphaProfilesPicker highlights PRIMARY profile, picks best completed run, and supports Use profile & Clone best run", () => {
    const v1: RegistryEntry = {
      ...BASE_ENTRY,
      alpha_id: "alpha-q130",
      alpha_version_id: "av_old",
      version_label: "v1.0",
      lifecycle_state: "SUPERSEDED",
      registered_at_utc_ms: 1_700_000_000_000,
      workspace_id: "ws_other",
      workspace_name: "Claude Workspace",
      registered_by: { user_id: "usr_claude", username: "claude-v13-admin", display_name: "Claude" },
    };
    const v2: RegistryEntry = {
      ...BASE_ENTRY,
      alpha_id: "alpha-q130",
      alpha_version_id: "av_primary",
      version_label: "v2.0",
      lifecycle_state: "ACTIVE",
      registered_at_utc_ms: 1_710_000_000_000,
      workspace_id: "ws_other",
      workspace_name: "Claude Workspace",
      registered_by: { user_id: "usr_claude", username: "claude-v13-admin", display_name: "Claude" },
    };

    const weakerRun = makeRunItem({
      run_id: "rrun_weak",
      display_label: "R-WFO-010",
      binding: { alpha_id: "alpha-q130", alpha_name: "Alpha Q130", alpha_version_id: "av_primary", av: "v2.0", digest: "a".repeat(64) },
      stats: [{ key: "oos_sharpe", label: "OOS sharpe", role: "OOS_SHARPE", value: "0.95", tone: "DEFAULT", availability: AVAILABLE, scope: "OOS", definition_id: null }],
    });
    const bestRun = makeRunItem({
      run_id: "rrun_best",
      display_label: "R-WFO-099",
      binding: { alpha_id: "alpha-q130", alpha_name: "Alpha Q130", alpha_version_id: "av_primary", av: "v2.0", digest: "a".repeat(64) },
      stats: [{ key: "oos_sharpe", label: "OOS sharpe", role: "OOS_SHARPE", value: "2.41", tone: "DEFAULT", availability: AVAILABLE, scope: "OOS", definition_id: null }],
    });

    expect(primaryVersionIdFor([v1, v2])).toBe("av_primary");
    expect(pickBestCompletedRun([weakerRun, bestRun])?.run_id).toBe("rrun_best");

    const onUseProfile = vi.fn();
    render(
      <MemoryRouter>
        <AlphaProfilesPicker
          draft={{ bound: true, alphaId: "alpha-q130", alphaVersionId: "av_old" }}
          registry={[v1, v2]}
          bindingsByVersion={new Map()}
          onSelectAlpha={vi.fn()}
          onUseProfile={onUseProfile}
          runsForAlpha={[weakerRun, bestRun]}
        />
      </MemoryRouter>,
    );

    expect(document.querySelector("[data-profile-primary-badge='av_primary']")?.textContent).toBe("PRIMARY");
    expect(document.querySelector("[data-profile-best-run='rrun_best']")?.textContent).toContain("R-WFO-099");
    expect(document.querySelector("[data-profile-best-run='rrun_best']")?.textContent).toContain("OOS Sharpe 2.410");

    const cloneLink = document.querySelector("[data-clone-best-run='rrun_best']") as HTMLAnchorElement;
    expect(cloneLink.getAttribute("href")).toBe("/research/quantbt/runs/new?from=rrun_best&workspace_id=ws_other");

    fireEvent.click(document.querySelector("[data-use-profile='av_primary']")!);
    expect(onUseProfile).toHaveBeenCalledWith(v2);
  });

  it("NewRunRoute propagates cross-workspace effectiveWorkspaceId and auto-fills randomSeed '42' when determinism requires a seed", async () => {
    const crossEntry: RegistryEntry = {
      ...BASE_ENTRY,
      alpha_id: "cross-alpha",
      alpha_version_id: "av_cross_1",
      display_name: "Cross Alpha",
      strategy_id: "cross-alpha",
      lifecycle_state: "ACTIVE",
      declaration: { ...BASE_ENTRY.declaration, determinism: { seed_required: true } },
      workspace_id: "ws_other",
      workspace_name: "Other Workspace",
    };

    const requestedUrls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("/api/v1/research/alphas")) {
        return json({ ...REGISTRY, entries: [crossEntry], total: 1, next_cursor: null });
      }
      if (url.includes("/api/v1/research/quantbt/atlas")) {
        return json(ATLAS_RESPONSE);
      }
      if (url.includes("/api/v1/research/datasets")) {
        return json(CATALOG);
      }
      if (url.includes("/api/v1/quantbt/runs")) {
        return json(makeResponse([]));
      }
      if (url.includes("/api/v1/research/runs/version-options")) {
        return json({ schema_version: "research.run-version-options.v1", context: { alpha_id: "cross-alpha", alpha_version_id: "av_cross_1" }, declared_timeframes: ["1h"], routes: [] });
      }
      return json({ error: { code: "RESEARCH_NOT_FOUND", message: "not found" } }, 404);
    }));

    render(
      <MemoryRouter initialEntries={["/research/quantbt/runs/new"]}>
        <NewRunRoute />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes("/api/v1/research/runs/version-options") && u.includes("workspace_id=ws_other"))).toBe(true);
    });

    const optTab = document.querySelector("[data-step-pill='optimization']") as HTMLButtonElement;
    expect(optTab).not.toBeNull();
    fireEvent.click(optTab);

    await waitFor(() => {
      const seedInput = document.querySelector("input[aria-label='Random seed']") as HTMLInputElement | null;
      expect(seedInput?.value).toBe("42");
    });
  });

  it("AlphaProfilesPicker prioritizes runnable ACTIVE profiles, hides non-runnable behind a toggle, and disables Use profile on dead versions", () => {
    const vRunnable: RegistryEntry = {
      ...BASE_ENTRY,
      alpha_id: "alpha-mix",
      alpha_version_id: "av_run",
      version_label: "v1.0.2",
      lifecycle_state: "ACTIVE",
      registered_at_utc_ms: 1_700_000_000_000,
    };
    const vDead: RegistryEntry = {
      ...BASE_ENTRY,
      alpha_id: "alpha-mix",
      alpha_version_id: "av_dead",
      version_label: "v1.0.3",
      lifecycle_state: "ACTIVE",
      registered_at_utc_ms: 1_720_000_000_000,
    };
    const bindings = new Map([
      [
        "av_run",
        {
          schema_version: "research.run-version-options.v1",
          context: { alpha_id: "alpha-mix", alpha_version_id: "av_run" },
          declared_timeframes: ["1h"],
          routes: [{ execution_route: "pct_equity", state: "COMPATIBLE", compatible_timeframes: ["1h"], compatible_recipe_keys: ["r1", "r2"], reason_code: null }],
        },
      ],
      [
        "av_dead",
        {
          schema_version: "research.run-version-options.v1",
          context: { alpha_id: "alpha-mix", alpha_version_id: "av_dead" },
          declared_timeframes: ["1h"],
          routes: [],
        },
      ],
    ]) as never;

    expect(primaryVersionIdFor([vDead, vRunnable], bindings)).toBe("av_run");

    render(
      <MemoryRouter>
        <AlphaProfilesPicker
          draft={{ bound: true, alphaId: "alpha-mix", alphaVersionId: "" }}
          registry={[vDead, vRunnable]}
          bindingsByVersion={bindings}
          onSelectAlpha={vi.fn()}
          onUseProfile={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(document.querySelector("[data-alpha-profile='av_run']")).not.toBeNull();
    expect(document.querySelector("[data-profile-primary-badge='av_run']")).not.toBeNull();
    expect(document.querySelector("[data-alpha-profile='av_dead']")).toBeNull();

    fireEvent.click(document.querySelector("[data-toggle-non-runnable]")!);
    expect(document.querySelector("[data-alpha-profile='av_dead']")).not.toBeNull();
    expect(document.querySelector("[data-profile-non-runnable='av_dead']")?.textContent).toBe("NO RUNNABLE MODE");
    const deadBtn = document.querySelector("[data-use-profile='av_dead']") as HTMLButtonElement;
    expect(deadBtn.disabled).toBe(true);
    expect(deadBtn.textContent).toBe("No runnable mode");
  });

  it("primaryVersionIdFor picks the newest ACTIVE version when runnable editions tie on recipe count and timeframes", () => {
    const older: RegistryEntry = {
      ...BASE_ENTRY,
      alpha_id: "delta-rsi-polynomial-alpha",
      alpha_version_id: "av_delta_101",
      version_label: "1.0.1",
      lifecycle_state: "ACTIVE",
      registered_at_utc_ms: 1_710_000_000_000,
    };
    const newer: RegistryEntry = {
      ...BASE_ENTRY,
      alpha_id: "delta-rsi-polynomial-alpha",
      alpha_version_id: "av_delta_102",
      version_label: "1.0.2",
      lifecycle_state: "ACTIVE",
      registered_at_utc_ms: 1_720_000_000_000,
    };
    const tiedBindings = new Map([
      [
        "av_delta_101",
        {
          schema_version: "research.run-version-options.v1",
          context: { alpha_id: "delta-rsi-polynomial-alpha", alpha_version_id: "av_delta_101" },
          declared_timeframes: ["1h"],
          routes: [{ execution_route: "signal_notional", state: "COMPATIBLE", compatible_timeframes: ["1h"], compatible_recipe_keys: ["r1", "r2"], reason_code: null }],
        },
      ],
      [
        "av_delta_102",
        {
          schema_version: "research.run-version-options.v1",
          context: { alpha_id: "delta-rsi-polynomial-alpha", alpha_version_id: "av_delta_102" },
          declared_timeframes: ["1h"],
          routes: [{ execution_route: "pct_equity", state: "COMPATIBLE", compatible_timeframes: ["1h"], compatible_recipe_keys: ["r1", "r2"], reason_code: null }],
        },
      ],
    ]) as never;

    expect(primaryVersionIdFor([older, newer], tiedBindings)).toBe("av_delta_102");
  });
});
