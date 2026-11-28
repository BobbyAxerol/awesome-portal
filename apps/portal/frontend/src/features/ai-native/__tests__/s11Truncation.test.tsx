/**
 * S11-B3 (F14-01) · the artifact table's truncation note: the server's
 * `rows_dropped` count when it publishes one, the typed "count not published"
 * otherwise, nothing for an artifact that is complete or not persisted. The
 * render case serves the screen 02 `recover` fixture with a counted
 * truncated artifact and reads the note in the Expand dialog.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatasetRouteMemory } from "../../../research/datasetClient";
import { AiNativeModule } from "../AiNativeModule";
import type { AiNativeArtifactManifest } from "../api/types";
import { artifactTruncationNote } from "../screens/AnalysisCard";
import { analysisList, AN_RESCOPED, ART, artifact, json, listPage, rescopedAnalysis, session, SID, writeFixture, MKT, ROWS_CURSOR, ANA } from "./fixtures";

const API = "/api/v1/quantbt/ai-native";
const CATALOG = { schema_version: "research.dataset-catalog.v1", coverage_rule: "month partitions", datasets: [] };

/** A manifest with the S11 field (typed loosely: the generated types follow the lead's regeneration). */
const counted = (patch: Partial<AiNativeArtifactManifest> & { rows_dropped?: number }) => ({ ...artifact(), ...patch }) as AiNativeArtifactManifest;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetDatasetRouteMemory();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("S11-B3 · F14-01 artifact truncation note", () => {
  it("says the count when the server published it, says it was not published otherwise, and nothing for a complete or not persisted artifact", () => {
    expect(artifactTruncationNote(counted({ truncated: true, coverage: "PARTIAL", rows_dropped: 7 }))).toBe("truncated · 7 rows past the output cap not kept");
    expect(artifactTruncationNote(counted({ truncated: true, coverage: "PARTIAL", rows_dropped: 0 }))).toBe("truncated · 0 rows past the output cap not kept");
    expect(artifactTruncationNote(counted({ truncated: true, coverage: "PARTIAL" }))).toBe("truncated · rows past the output cap not kept · count not published");
    expect(artifactTruncationNote(counted({ truncated: false }))).toBeNull();
    expect(artifactTruncationNote(counted({ truncated: true, coverage: "PARTIAL", state: "NOT_PERSISTED", digest: null, inline_rows: null, not_persisted_reason: "OUTPUT_CAP_EXCEEDED" })))
      .toBeNull();
  });

  it("renders the note under the artifact head in the Expand dialog of 02", async () => {
    const fixture = writeFixture("recover");
    const doc = { ...rescopedAnalysis(), artifacts: [counted({ artifact_id: ART(8), attempt_id: ANA(8), rows_count: 9, truncated: true, coverage: "PARTIAL", next_cursor: ROWS_CURSOR,
      rows_dropped: 7 })], etag: "\"an-rescoped-s11\"" };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/v1/research/datasets")) return json(200, CATALOG);
      if (url.startsWith(`${API}/market-context/${MKT}/bars`)) return json(200, fixture.bars, { ETag: fixture.bars.etag });
      if (url.startsWith(`${API}/market-context/${MKT}`)) return json(200, fixture.binding);
      if (url.startsWith(`${API}/analyses?`)) return json(200, analysisList(fixture.analyses.map((item) => (item.analysis_id === AN_RESCOPED ? doc : item))));
      if (method === "GET" && url === `${API}/analyses/${AN_RESCOPED}`) return json(200, doc, { ETag: doc.etag });
      const other = fixture.analyses.find((item) => url.startsWith(`${API}/analyses/${item.analysis_id}`));
      if (other && method === "GET" && !url.includes("/rows")) return json(200, other, { ETag: other.etag });
      if (url.includes("/exposures")) return json(200, fixture.exposures);
      if (url.includes("/snapshot")) return json(200, fixture.snapshot);
      if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: fixture.activity, next_after_seq: null, has_more: false,
        event_cursor: 0, as_of_utc_ms: 1 });
      return json(200, listPage([session()]));
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/research/quantbt/ai-native/write/${SID}`]}>
          <Routes>
            <Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(document.querySelector(`[data-analysis-card="${AN_RESCOPED}"] [data-status-chip]`)).not.toBeNull());
    const card = document.querySelector(`[data-analysis-card="${AN_RESCOPED}"]`) as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Open code" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversation · expanded" });
    const holder = dialog.querySelector(`[data-artifact="${ART(8)}"]`) as HTMLElement;
    const note = holder.querySelector("[data-artifact-truncation]") as HTMLElement;
    expect(note.textContent).toBe("truncated · 7 rows past the output cap not kept");
    expect(note.className).toContain("mono");
    expect((holder.querySelector("[data-artifact-head]") as HTMLElement).contains(note)).toBe(false);
  });
});
