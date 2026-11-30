/**
 * A3 §7.5 · C3 (DX-374, FC-04a) — New Run reads every registry page.
 *
 * The registry is served newest first in pages of 200 (`alpha-import.service.ts`, keyset `registered_at DESC,
 * alpha_version_id DESC`). New Run read only the first page, so once a workspace held more versions than one page the
 * built-in Delta alpha (registered first) fell off the Alpha list and could not be bound. `registryAll` follows the
 * served `next_cursor` verbatim until the server says the list is complete, stops at its page bound and says so, and
 * keeps one row per `alpha_version_id` whatever page it arrived on.
 *
 * The page shape is the published registry fixture; 202 versions = 201 imported + the built-in, the closing workload
 * the report names (A3 §7.5), so the built-in sits on page 2.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type RegistryEntry, type RegistryListResponse, alphaImportApi } from "./alphaImportClient";
import type { AtlasDocument } from "./atlas";
import { NewRunRoute } from "./NewRunRoute";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => window.sessionStorage.clear());

const ROOT = join(__dirname, "..", "..", "..", "..", "..");
const fixture = <T,>(name: string): T => JSON.parse(readFileSync(join(ROOT, "packages/contracts/fixtures", name), "utf8")) as T;
const REGISTRY = fixture<RegistryListResponse>("research-alpha-import.registry.valid.json");
const ATLAS_RESPONSE = fixture<{ atlas: AtlasDocument }>("research-foundation.atlas-current.valid.json");
const CATALOG = fixture<unknown>("research-preflight.dataset-catalog.valid.json");
const ENTRY = REGISTRY.entries[0]!;
const PAGE = 200;
const BUILT_IN = "delta-rsi-polynomial-alpha";
const BUILT_IN_VERSION = "av_delta_rsi_polynomial_alpha_1_0_0";
/* An opaque cursor with characters a careless client would re-encode or split. */
const cursorOf = (page: number) => `kc1.query-k1.opaque/${page}+==?x=1&y`;

function entry(alphaId: string, versionId: string, registeredAt: number, lifecycle: RegistryEntry["lifecycle_state"] = "DRAFT"): RegistryEntry {
  return { ...ENTRY, alpha_id: alphaId, alpha_version_id: versionId, display_name: alphaId, strategy_id: alphaId, lifecycle_state: lifecycle, registered_at_utc_ms: registeredAt };
}

/** 201 imported versions (newest first) and the built-in last: the order the server serves. */
function workspace(imported = 201): RegistryEntry[] {
  const rows = Array.from({ length: imported }, (_, index) => entry(`qe-import-${index}`, `av_qe_import_${index}_1_0_0`, 1_793_000_000_000 - index * 1000));
  return [...rows, entry(BUILT_IN, BUILT_IN_VERSION, 1_780_000_000_000, "ACTIVE")];
}

function pages(rows: RegistryEntry[], size = PAGE): RegistryListResponse[] {
  const out: RegistryListResponse[] = [];
  for (let start = 0; start < rows.length; start += size) {
    const last = start + size >= rows.length;
    out.push({ ...REGISTRY, entries: rows.slice(start, start + size), total: rows.length, next_cursor: last ? null : cursorOf(out.length + 1) });
  }
  return out;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Serves the registry by the cursor it was sent back (page n for `cursorOf(n)`), plus the reads New Run makes on open. */
function serve(served: RegistryListResponse[] | ((cursor: string | null, call: number) => RegistryListResponse), requestedSpec: unknown = null) {
  const registryUrls: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (requestedSpec !== null && url.pathname.endsWith("/requested-spec")) return json(requestedSpec);
    if (url.pathname === "/api/v1/research/alphas") {
      registryUrls.push(url);
      const cursor = url.searchParams.get("cursor");
      if (typeof served === "function") return json(served(cursor, registryUrls.length));
      const index = cursor === null ? 0 : served.findIndex((_, page) => cursorOf(page) === cursor);
      return index < 0 ? json({ error: { code: "RESEARCH_ALPHA_REGISTRY_CURSOR_INVALID", message: "cursor" }, request_id: "r" }, 400) : json(served[index]);
    }
    if (url.pathname === "/api/v1/research/quantbt/atlas") return json(ATLAS_RESPONSE);
    if (url.pathname === "/api/v1/research/datasets") return json(CATALOG);
    return json({ error: { code: "RESEARCH_NOT_FOUND", message: "not found" }, request_id: "req_1" }, 404);
  }));
  return registryUrls;
}

async function open(href: string) {
  render(
    <MemoryRouter initialEntries={[href]}>
      <NewRunRoute />
    </MemoryRouter>,
  );
  await waitFor(() => expect(document.querySelector("[data-screen=new-run]")).not.toBeNull());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
}

const alphaOptions = () => [...(screen.getByRole("combobox", { name: "Alpha" }) as HTMLSelectElement).options].map((option) => option.value).filter(Boolean);
const versionSelect = () => screen.getByRole("combobox", { name: "Alpha version" }) as HTMLSelectElement;

describe("C3 registryAll (client)", () => {
  it("reads every page of a 202-version workspace, sends each served cursor back verbatim, and keeps the built-in once", async () => {
    const urls = serve(pages(workspace()));
    const result = await alphaImportApi.registryAll("ws_c3");
    expect(result.complete).toBe(true);
    expect(result.entries).toHaveLength(202);
    expect(result.entries.filter((row) => row.alpha_version_id === BUILT_IN_VERSION)).toHaveLength(1);
    expect(urls).toHaveLength(2);
    expect(urls[0]!.searchParams.get("cursor")).toBeNull();
    expect(urls[1]!.searchParams.get("cursor")).toBe(cursorOf(1));
    expect(urls.every((url) => url.searchParams.get("workspace_id") === "ws_c3")).toBe(true);
  });

  it("stops at its page bound and says the list is not complete (never a large limit in place of paging)", async () => {
    const urls = serve((_cursor, call) => ({ ...REGISTRY, entries: [entry(`qe-loop-${call}`, `av_qe_loop_${call}`, call)], total: 9999, next_cursor: cursorOf(call) }));
    const result = await alphaImportApi.registryAll("ws_c3", 3);
    expect(urls).toHaveLength(3);
    expect(urls.every((url) => url.searchParams.get("limit") === null)).toBe(true);
    expect(result.complete).toBe(false);
    expect(result.entries).toHaveLength(3);
  });

  it("a version that a later page repeats (the list moved between reads) is listed once, at its first position", async () => {
    const rows = workspace();
    const [first, second] = pages(rows);
    const shifted = { ...second!, entries: [first!.entries[PAGE - 1]!, ...second!.entries] };
    serve([first!, shifted]);
    const result = await alphaImportApi.registryAll("ws_c3");
    expect(result.entries).toHaveLength(202);
    expect(new Set(result.entries.map((row) => row.alpha_version_id)).size).toBe(202);
    expect(result.entries[PAGE - 1]!.alpha_version_id).toBe(rows[PAGE - 1]!.alpha_version_id);
  });

  it("a page that fails is a failure of the whole read, not a short list called complete", async () => {
    const [first] = pages(workspace());
    serve((cursor) => (cursor === null ? first! : (undefined as never)));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      return url.searchParams.get("cursor") === null ? json(first) : json({ error: { code: "RESEARCH_ALPHA_REGISTRY_CURSOR_INVALID", message: "Alpha registry cursor is invalid or expired." }, request_id: "r2" }, 400);
    }));
    await expect(alphaImportApi.registryAll("ws_c3")).rejects.toMatchObject({ status: 400, code: "RESEARCH_ALPHA_REGISTRY_CURSOR_INVALID" });
  });
});

describe("C3 New Run over 202 versions (route)", () => {
  it("offers the built-in Delta alpha from page 2, once", async () => {
    serve(pages(workspace()));
    await open("/research/quantbt/runs/new");
    const options = alphaOptions();
    expect(options.filter((id) => id === BUILT_IN)).toHaveLength(1);
    expect(options).toContain("qe-import-0");
    expect(options).toContain("qe-import-200");
  });

  it("binds a version that sits past the page boundary through the `?alpha=&av=` prefill, by its exact id", async () => {
    serve(pages(workspace()));
    await open(`/research/quantbt/runs/new?alpha=${BUILT_IN}&av=${BUILT_IN_VERSION}`);
    expect((screen.getByRole("combobox", { name: "Alpha" }) as HTMLSelectElement).value).toBe(BUILT_IN);
    expect(versionSelect().value).toBe(BUILT_IN_VERSION);
  });

  it("a page bound reached is partial, never complete: New Run names what it did not read", async () => {
    serve((_cursor, call) => ({ ...REGISTRY, entries: [entry(`qe-loop-${call}`, `av_qe_loop_${call}`, call)], total: 9999, next_cursor: cursorOf(call) }));
    await open("/research/quantbt/runs/new");
    expect(document.body.textContent).toContain("registry pages past the first 25");
  });

  it("a linked version the registry no longer serves to this workspace (access lost) is said, not bound and not blank", async () => {
    const rows = workspace().filter((row) => row.alpha_version_id !== "av_qe_import_150_1_0_0");
    serve(pages(rows));
    await open("/research/quantbt/runs/new?alpha=qe-import-150&av=av_qe_import_150_1_0_0");
    expect((screen.getByRole("combobox", { name: "Alpha" }) as HTMLSelectElement).value).toBe("");
    const notice = document.querySelector("[data-linked-version-missing]");
    expect(notice?.textContent).toContain("av_qe_import_150_1_0_0");
    expect(notice?.textContent).toContain("not in the registry this workspace serves");
  });

  it("a copied run whose version this workspace no longer serves keeps the id visible and says it cannot be bound", async () => {
    const rows = workspace().filter((row) => row.alpha_version_id !== "av_qe_import_150_1_0_0");
    /* The cell's own advanced requested spec (A3-F inventory), bound to the version that left the registry. */
    const copied = {
      schema_version: "research.run-requested-spec.v1", run_id: "rrun_787ef3bcd29988b448a86d2f15f5b920",
      requested_spec: {
        schema_version: "research.requested-spec.v1", protocol: "advanced", strategy_id: "qe-import-150", execution_route: "signal_notional",
        data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
        client: { engine_release_id: "er_quantbt_111", config_digest: "69c9431ee0ca57987fa9e7feff35af8dccc7ac575dc74cc5f72812a3c8e72220" },
        walk_forward: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z", split_mode: "2026-07-01T00:00:00Z", frequency: "weekly", window_mode: "expanding" },
        alpha_binding: { alpha_id: "qe-import-150", alpha_version_id: "av_qe_import_150_1_0_0" },
        optimization_mode: "mode_1_decay", optimization_schedule: "global", optuna_trials: 3, random_seed: 42, early_stopping: null,
        optimization_config: {}, parameter_space_overrides: [], route_params: {}, not_publishable: false,
      },
      requested_spec_digest: "a".repeat(64), alpha_id: "qe-import-150", alpha_version_id: "av_qe_import_150_1_0_0",
      execution_profile_id: "p10.delta-signal-notional-wfo.v1", created_at_utc_ms: 1793628606179, clone: { intent_kind: "NEW", requires_fresh_preflight: true },
    };
    serve(pages(rows), copied);
    await open("/research/quantbt/runs/new?from=rrun_787ef3bcd29988b448a86d2f15f5b920");
    await waitFor(() => expect(document.querySelector("[data-selected-version-missing]")).not.toBeNull());
    expect(document.querySelector("[data-selected-version-missing]")?.textContent).toContain("selected version av_qe_import_150_1_0_0 · not in the registry this workspace serves");
  });
});
