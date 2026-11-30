/**
 * AI Native Loop — 04 `dataset_id` / `symbol` / `timeframe` (S12-P30A,
 * walk-through #13).
 *
 * The plan inputs and the batch composer type these three by hand. The Research
 * dataset catalog already publishes them, so the fields offer its values
 * (`datalist`): datasets, then the symbols and clocks of the dataset named in
 * the field. They stay typed fields: the compiler is what admits a value, and
 * a catalog read that fails costs the reader only the suggestions.
 *
 * What this never does: pick a value, reject one, or say a dataset is admitted
 * for a run (the catalog does not publish that; preflight answers it).
 */

import { useQuery } from "@tanstack/react-query";
import { useId } from "react";

import { catalogFailureState, readDatasetCatalog, type DatasetCatalog } from "../../../research/datasetClient";
import { aiNativeKeys } from "../api/queryKeys";

export interface DatasetChoices {
  catalog: DatasetCatalog | null;
  /** Why there are no choices to offer; null while reading or when they are read. */
  failure: string | null;
}

export type PlanDataField = "dataset_id" | "symbol" | "timeframe";
const FIELDS: readonly PlanDataField[] = ["dataset_id", "symbol", "timeframe"];

/** The catalog read 00, 01 and 02 share (one key, one request). */
export function useDatasetChoices(actor: string, workspaceKey: string, enabled: boolean): DatasetChoices {
  const read = useQuery({
    queryKey: aiNativeKeys.capability(actor, workspaceKey, "datasets"),
    queryFn: ({ signal }) => readDatasetCatalog(undefined, signal),
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
  });
  /* A body with no dataset list offers nothing; the fields stay typed. */
  return { catalog: read.data && Array.isArray(read.data.datasets) ? read.data : null, failure: read.error ? catalogFailureState(read.error).reason : null };
}

function optionsOf(catalog: DatasetCatalog | null, datasetId: string): Record<PlanDataField, readonly string[]> {
  const dataset = catalog?.datasets.find((item) => item.dataset_id === datasetId.trim()) ?? null;
  return {
    dataset_id: catalog?.datasets.map((item) => item.dataset_id) ?? [],
    symbol: dataset?.symbols.state === "PUBLISHED" ? dataset.symbols.items.map((item) => item.symbol) : [],
    timeframe: dataset?.timeframes ?? [],
  };
}

/** The one line under the fields: what the offered lists do not cover. */
function noteOf(choices: DatasetChoices, datasetId: string): string | null {
  if (choices.failure !== null) return `choices not read · ${choices.failure} · the fields still take typed values`;
  const id = datasetId.trim();
  if (choices.catalog === null || id.length === 0) return null;
  const dataset = choices.catalog.datasets.find((item) => item.dataset_id === id);
  if (!dataset) return `${id} is not in the dataset catalog · no symbols or clocks to offer`;
  if (dataset.availability !== "available") return `${id} · ${dataset.availability}${dataset.unavailable_reason ? ` · ${dataset.unavailable_reason}` : ""}`;
  if (dataset.symbols.state !== "PUBLISHED") return `symbols NOT_PUBLISHED${dataset.symbols.reason ? ` · ${dataset.symbols.reason}` : ""} · type the symbol`;
  return dataset.symbols.truncated ? "list truncated by the catalog · any symbol can be typed" : null;
}

export function PlanDataFields({
  values,
  onEdit,
  attribute,
  choices = null,
}: {
  values: Record<PlanDataField, string>;
  onEdit: (field: PlanDataField, value: string) => void;
  /** The form's own test hook on each input. */
  attribute: "data-plan-input" | "data-batch-input";
  /** Null: this mount reads no catalog; the fields are plain typed inputs. */
  choices?: DatasetChoices | null;
}) {
  const base = useId().replace(/:/g, "");
  const options = optionsOf(choices?.catalog ?? null, values.dataset_id);
  const note = choices ? noteOf(choices, values.dataset_id) : null;
  return (
    <>
      {FIELDS.map((field) => (
        <div key={field}>
          <label className="an-lesson-field">
            <span className="an-lbl">{field}</span>
            <input className="mono" list={choices ? `${base}-${field}` : undefined} value={values[field]} onChange={(event) => onEdit(field, event.target.value)} {...{ [attribute]: field }} />
          </label>
          {choices ? (
            <datalist id={`${base}-${field}`}>
              {options[field].map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          ) : null}
        </div>
      ))}
      {note ? (
        <span className="mono an-note" data-plan-data-note>
          {note}
        </span>
      ) : null}
    </>
  );
}
