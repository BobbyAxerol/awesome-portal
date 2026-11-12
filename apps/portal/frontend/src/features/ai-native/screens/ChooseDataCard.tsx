/**
 * AI Native Loop — Choose data card (spec 01 §3.2, §8.4; VD-V50-01-1).
 *
 * Reads the existing Research dataset catalog and lets the reader pick a
 * dataset, a symbol and a clock before or during a conversation. Data is
 * optional for chat (I01): nothing here is required to Send.
 *
 * The card shows the catalog's own facts — availability, usage scopes, the
 * symbols it published — and never merges "readable for analysis" with
 * "admitted for imported execution": the catalog does not publish the second
 * fact, so the card does not claim it (spec 00 §8.1, handoff §6.3).
 *
 * What the card never does: resolve market data, read bars or create a
 * session. A pick is a selection; with a session it is pinned through
 * `context.update` by the screen, without a session it travels as the
 * session's initial context at the first Send.
 *
 * The card stays on screen after a pick (B5): the selection is drawn inside
 * it, the symbol and clock pickers stay usable, and a dataset pick defaults
 * the clock to the first clock the catalog publishes for that dataset —
 * never a clock this file names. Copy (DX-50): the catalog's own facts, its
 * description when it publishes one, and a typed `admission · not published`
 * chip for the imported-execution fact the catalog does not publish.
 *
 * ANPI-A4-UI-01 (A4 integrated acceptance): the row is three columns on a
 * desktop (radio · heading + symbols · status chips in a right column of
 * the same grid); under 660px the grid is one column, so the status chips
 * sit under the heading as a row and the symbols keep the full width. A
 * symbol label never breaks inside the symbol (`.an-dataset-*`, aiNative.css).
 */

import { useId } from "react";

import type { CatalogDataset, DatasetCatalog } from "../../../research/datasetClient";
import type { ResearchState } from "../../../research/state";
import { StateNotice } from "../shell/StateNotice";
import { selectionLabel, type DataSelection } from "../state/axes";

/** The dataset's description when the catalog publishes one (DX-50), else its venue line. */
export function datasetDescription(dataset: CatalogDataset): string {
  const published = (dataset as CatalogDataset & { description?: unknown }).description;
  return typeof published === "string" && published.trim().length > 0 ? published : dataset.venue;
}

/** A dataset pick: the first catalog-published clock of that dataset, or none when it publishes none (B5). */
export function datasetPick(dataset: CatalogDataset): DataSelection {
  return { datasetId: dataset.dataset_id, symbol: null, clock: dataset.timeframes[0] ?? null, range: null };
}

export function ChooseDataCard({
  catalog,
  state,
  selection,
  onSelect,
  onRetry,
}: {
  catalog: DatasetCatalog | null;
  state: ResearchState;
  selection: DataSelection | null;
  onSelect: (selection: DataSelection | null) => void;
  onRetry: () => void;
}) {
  const chosen = catalog?.datasets.find((dataset) => dataset.dataset_id === selection?.datasetId) ?? null;
  const label = selectionLabel(selection);
  return (
    <div className="an-card" style={{ overflow: "hidden" }} data-choose-data>
      <div className="an-card-head an-choose-head" style={{ alignItems: "center" }}>
        <span className="an-lbl">Choose data</span>
        <span style={{ flex: 1 }} />
        <span className="mono an-note an-choose-selected">{label ? `selected: ${label}` : "nothing selected"}</span>
        {selection ? (
          <button type="button" className="an-btn quiet" style={{ padding: "1px 6px", fontSize: 10.5 }} onClick={() => onSelect(null)}>
            Clear
          </button>
        ) : null}
      </div>
      {state.state === "available" && catalog ? (
        <div role="radiogroup" aria-label="Dataset">
          {catalog.datasets.map((dataset) => (
            <DatasetRow key={dataset.dataset_id} dataset={dataset} selection={selection} onSelect={onSelect} />
          ))}
          {catalog.datasets.length === 0 ? (
            <div className="an-empty-row">
              <span className="an-chip grey">empty · not a failure</span>
              <span style={{ fontSize: 12 }}>The catalog lists no dataset in this workspace.</span>
            </div>
          ) : null}
        </div>
      ) : (
        <div style={{ padding: 10 }}>
          <StateNotice
            title="Dataset catalog"
            state={state}
            recovery={
              <button type="button" className="an-btn" onClick={onRetry}>
                Read again
              </button>
            }
          />
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", flexWrap: "wrap" }}>
        <span className="an-lbl">Clock</span>
        {chosen ? (
          chosen.timeframes.map((clock) => (
            <button
              key={clock}
              type="button"
              className="an-clock"
              aria-pressed={selection?.clock === clock}
              onClick={() => onSelect({ datasetId: chosen.dataset_id, symbol: selection?.symbol ?? null, clock, range: selection?.range ?? null })}
            >
              {clock}
            </button>
          ))
        ) : (
          <span className="mono an-note">pick a dataset first</span>
        )}
        {chosen ? <span className="mono an-note">{chosen.source_timezone} · {chosen.calendar_policy}</span> : null}
      </div>
    </div>
  );
}

function DatasetRow({
  dataset,
  selection,
  onSelect,
}: {
  dataset: CatalogDataset;
  selection: DataSelection | null;
  onSelect: (selection: DataSelection | null) => void;
}) {
  const on = selection?.datasetId === dataset.dataset_id;
  const unavailable = dataset.availability !== "available";
  const reasonId = useId();
  return (
    <div className={`an-dataset ${on ? "on" : ""}`.trim()}>
      <button
        type="button"
        role="radio"
        className="an-radio"
        aria-checked={on}
        aria-label={dataset.dataset_id}
        aria-describedby={unavailable ? reasonId : undefined}
        disabled={unavailable}
        onClick={() => (on ? undefined : onSelect(datasetPick(dataset)))}
      />
      <div className="an-dataset-main">
        <div className="an-dataset-head">
          <span className="mono an-dataset-id" style={{ fontSize: 11.5, fontWeight: 600 }}>
            {dataset.dataset_id}
          </span>
          <span style={{ fontSize: 11, color: "var(--ink-soft)" }}>{datasetDescription(dataset)}</span>
          <span className="mono an-note">{dataset.source_class}</span>
        </div>
        <span className="an-dataset-status">
          <span className={`an-chip ${unavailable ? "grey" : "green"}`} title="dataset availability · as the catalog publishes it">
            {dataset.availability}
          </span>
          {dataset.usage_scopes.length > 0 ? (
            <span className="an-chip" title="usage scopes the catalog publishes · reading for analysis">
              {dataset.usage_scopes.join(" · ")}
            </span>
          ) : null}
          <span
            className="an-chip grey"
            title="imported execution admission is answered per run by preflight · the catalog does not publish it · reading stays selectable"
          >
            admission · not published
          </span>
        </span>
        <div className="an-dataset-symbols">
          {dataset.symbols.state === "PUBLISHED" ? (
            dataset.symbols.items.map((item) => (
              <button
                key={item.symbol}
                type="button"
                className="an-symbol"
                aria-pressed={on && selection?.symbol === item.symbol}
                disabled={unavailable}
                onClick={() =>
                  onSelect({ datasetId: dataset.dataset_id, symbol: item.symbol, clock: on ? selection?.clock ?? null : dataset.timeframes[0] ?? null, range: on ? selection?.range ?? null : null })
                }
              >
                <span className="mono an-symbol-label" style={{ fontSize: 11, fontWeight: 600 }}>
                  {item.symbol}
                </span>
                {item.contract_kind ? <span className="an-chip">{item.contract_kind}</span> : null}
              </button>
            ))
          ) : (
            <span className="mono an-note">symbols NOT_PUBLISHED{dataset.symbols.reason ? ` · ${dataset.symbols.reason}` : ""}</span>
          )}
          {dataset.symbols.truncated ? <span className="mono an-note">list truncated by the catalog</span> : null}
        </div>
        {unavailable ? (
          <span id={reasonId} className="an-reason mono" data-reason>
            {dataset.dataset_id} · {dataset.availability}
            {dataset.unavailable_reason ? ` · ${dataset.unavailable_reason}` : ""}
          </span>
        ) : null}
      </div>
    </div>
  );
}
