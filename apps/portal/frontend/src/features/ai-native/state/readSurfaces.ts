/**
 * AI Native Loop — 05 Read results surfaces drawn from data (S11-A1, F5-22):
 * the Source and Plots dock tabs and the chart status words.
 *
 * Source reads the run's own Evidence Hub `core` / `run_declaration`
 * verbatim (the reader's Research read, spec 05 §6); the source text is not
 * published to AI Native (BR-11), said as a typed absence. Plots lists the
 * layers the 05 chart draws: the session's market candles and the run's
 * QuantBT layer in the selected lane; helper plots stay NOT_COMPUTED (BR-51).
 *
 * What this never does: compute a value, fill a digest, or show 0 / - / N/A.
 */

import type { EvidenceHub } from "../../../research/evidenceClient";
import type { AiNativeMarketBinding, ReadLane } from "../api/types";
import { HELPER_NOT_COMPUTED } from "./drafts";

export interface SurfaceRow {
  key: string;
  value: string;
  absent: boolean;
  title: string;
}

export const SOURCE_TEXT_ABSENT = "source text · NOT_PUBLISHED · no source text read for AI Native (BR-11) · open the version in Research";

const fact = (key: string, value: string | null | undefined, field: string): SurfaceRow =>
  value === null || value === undefined || value === ""
    ? { key, value: "NOT_PUBLISHED", absent: true, title: `${field} not published by the Evidence Hub of this run` }
    : { key, value, absent: false, title: `${field} · the run's Evidence Hub, verbatim` };

/** The run's source identity from its Hub read; null while no Hub is read (the caller says why). */
export function hubSourceRows(hub: EvidenceHub | null): SurfaceRow[] | null {
  if (hub === null) return null;
  const core = (hub.core ?? null) as Partial<NonNullable<EvidenceHub["core"]>> | null;
  const declaration = (hub as { run_declaration?: { state?: string; alpha_binding?: { alpha_id: string; alpha_version_id: string } | null; declaration_digest?: string | null } }).run_declaration ?? null;
  const binding = declaration?.alpha_binding ?? null;
  const data = core?.data ?? null;
  return [
    fact("alpha version", binding ? `${binding.alpha_id} · ${binding.alpha_version_id}` : declaration ? `${declaration.state ?? "NOT_PUBLISHED"}` : null, "run_declaration.alpha_binding"),
    fact("declaration", declaration?.declaration_digest ?? null, "run_declaration.declaration_digest"),
    fact("adapter", core?.source_adapter_id ?? null, "core.source_adapter_id"),
    fact("engine", core?.engine_version ?? null, "core.engine_version"),
    fact("source transform", core?.source_transform_digest ?? null, "core.source_transform_digest"),
    fact("requested spec", core?.requested_spec_digest ?? null, "core.requested_spec_digest"),
    fact("effective spec", core?.effective_spec_digest ?? null, "core.effective_spec_digest"),
    fact("data", data && data.dataset_id ? `${data.dataset_id} · ${data.symbol ?? "symbol not published"} ${data.timeframe ?? "timeframe not published"}` : null, "core.data"),
  ];
}

/** The layers the 05 chart draws, in order; a layer that is not drawn says why. `wait` (S12-P29): the words while the snapshot has not said what is pinned. */
export function readPlotRows(input: { binding: AiNativeMarketBinding | null; bindingRef: string | null; runId: string | null; lane: ReadLane; conflict: boolean; wait?: string | null }): SurfaceRow[] {
  const { binding, bindingRef, runId, lane, conflict, wait = null } = input;
  const market: SurfaceRow =
    bindingRef === null
      ? { key: "market", value: wait ?? "UNBOUND · no market context pinned in this session", absent: true, title: wait ? "the session snapshot names the market context" : "pin data on 01 or 02 · 05 draws the session's market context" }
      : binding === null
        ? { key: "market", value: `${bindingRef} · not read yet`, absent: true, title: "market-context read pending or refused" }
        : { key: "market", value: `${binding.symbol} ${binding.timeframe} candles · ${binding.source_kind.toLowerCase()}`, absent: false, title: `snapshot ${binding.snapshot.ref} · market-context · candles only, never a result` };
  const quantbt: SurfaceRow =
    runId === null
      ? { key: "QuantBT", value: wait ?? "UNBOUND · no run selected", absent: true, title: wait ? "the session snapshot names the run" : "pick a run in the Choose run card" }
      : conflict
        ? { key: "QuantBT", value: `${runId} · hidden · 409 in this lane`, absent: true, title: "lanes are never combined · the current-source lane answered 409" }
        : { key: "QuantBT", value: `${runId} · ${lane === "HISTORICAL" ? "historical" : "current-source"} lane`, absent: false, title: "the run's evidence in the selected lane · results in the Results tab" };
  return [market, quantbt, { key: "helpers", value: HELPER_NOT_COMPUTED, absent: true, title: "helper plots need a reviewed helper binding" }];
}
