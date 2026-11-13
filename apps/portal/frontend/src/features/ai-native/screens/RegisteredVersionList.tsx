/**
 * AI Native Loop — the registered-version list of a source picker (01 `Open
 * existing alpha`, 02 `Pick a source`). ANPI-P7-UI-02 (A4 integrated
 * acceptance, IQ2): a long or busy population is a bounded surface, never a
 * silent first page.
 *
 *  - the server page is `GET authoring/sources` (≤ 200 registered entries,
 *    `total`, `next_cursor`); later pages are read one click at a time
 *    through `useRegisteredPages` (S12-P29A) and appended in the server's
 *    order — nothing is fetched unbounded;
 *  - the list mounts at most `REGISTERED_PAGE_SIZE` rows; Previous/Next move
 *    through local windows of what is already loaded; a filter narrows the loaded
 *    rows by alpha id, version label and lifecycle state (client side, over
 *    loaded rows only, and it says so);
 *  - the count line names what is shown, what is loaded, the server total
 *    (or `total not published`) and whether more pages exist, so a cap is never
 *    mistaken for completeness;
 *  - rows are rendered by the caller (their actions, reasons and disabled
 *    states stay the caller's); this component holds no action and writes
 *    nothing.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { AiNativeAuthoringSources } from "../api/types";
import { useRegisteredPages } from "../state/drafts";

export const REGISTERED_PAGE_SIZE = 50;

export interface RegisteredRow {
  entry: Record<string, unknown>;
  /** `alpha_version_id` when the entry publishes one; a row without it is drawn as absent by the caller. */
  versionId: string | null;
  alphaId: string | null;
  /** Words first: alpha id · version · lifecycle state (the parts the entry publishes). */
  label: string;
  /** Position in the loaded list (server order), for keys of rows without a version id. */
  index: number;
}

export function registeredRowOf(entry: Record<string, unknown>, index: number): RegisteredRow {
  const versionId = typeof entry.alpha_version_id === "string" ? entry.alpha_version_id : null;
  const alphaId = typeof entry.alpha_id === "string" ? entry.alpha_id : null;
  const label = [entry.alpha_id, entry.version ?? entry.version_label, entry.lifecycle_state].filter((part): part is string => typeof part === "string").join(" · ");
  return { entry, versionId, alphaId, label, index };
}

const matches = (row: RegisteredRow, needle: string): boolean => {
  if (needle === "") return true;
  const hay = `${row.label} ${row.versionId ?? ""}`.toLowerCase();
  return needle.split(/\s+/).filter(Boolean).every((part) => hay.includes(part));
};

export function registeredCountLine(input: { start: number; shown: number; matching: number; loaded: number; total: number | null; filter: string; more: boolean; pageCount: number }): string {
  const range = input.shown === 0 ? "0–0" : `${input.start + 1}–${input.start + input.shown}`;
  const parts = [`showing ${range} of ${input.matching} matching loaded · ${input.loaded} loaded`];
  parts.push(input.total === null ? "total not published" : `${input.total} registered in this workspace`);
  if (input.total !== null && input.loaded < input.total) parts.push(`partial · ${input.loaded} of ${input.total} loaded`);
  if (input.pageCount > 1) parts.push(`${input.pageCount} pages read`);
  parts.push(input.more ? "more on the server" : "no further server page published");
  if (input.filter) parts.push(`filter applies to loaded rows only`);
  return parts.join(" · ");
}

export function RegisteredVersionList({
  first,
  renderRow,
  alphaId = null,
  idPrefix,
}: {
  /** The shared `authoring/sources` read (first page). */
  first: AiNativeAuthoringSources;
  renderRow: (row: RegisteredRow) => ReactNode;
  /** S12-P29: a cursor binds the filter it was issued for. */
  alphaId?: string | null;
  idPrefix: string;
}) {
  const pages = useRegisteredPages(first, alphaId);
  const sources = pages.sources ?? first;
  const [view, setView] = useState({ scope: pages.scope, filter: "", start: 0 });
  const { filter, start } = view.scope === pages.scope ? view : { filter: "", start: 0 };
  const rowBox = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => sources.registered.entries.map((entry, index) => registeredRowOf(entry, index)), [sources.registered.entries]);
  const needle = filter.trim().toLowerCase();
  const matching = useMemo(() => rows.filter((row) => matches(row, needle)), [rows, needle]);
  const shown = matching.slice(start, start + REGISTERED_PAGE_SIZE);
  // Only local navigation/filter/scope changes reset scroll. A server completion
  // keeps the person's current window, filter, scroll and keyboard focus.
  useEffect(() => { if (rowBox.current) rowBox.current.scrollTop = 0; }, [pages.scope, filter, start]);
  const total = sources.registered.total;
  const more = sources.registered.next_cursor !== null;
  const previous = start > 0;
  const next = start + REGISTERED_PAGE_SIZE < matching.length;
  const count = registeredCountLine({ start, shown: shown.length, matching: matching.length, loaded: rows.length, total, filter: needle, more, pageCount: pages.pageCount });
  const filterId = `${idPrefix}-registered-filter`;
  const rowsId = `${idPrefix}-registered-rows`;
  return (
    <div className="an-registered-list" data-registered-list data-registered-loaded={rows.length} data-registered-shown={shown.length}>
      <div className="an-registered-head">
        <label className="mono an-note" htmlFor={filterId}>
          filter
        </label>
        <input
          id={filterId}
          type="search"
          className="mono an-registered-filter"
          value={filter}
          placeholder="alpha id · version · state"
          aria-describedby={`${idPrefix}-registered-count`}
          onChange={(event) => {
            setView({ scope: pages.scope, filter: event.target.value, start: 0 });
          }}
        />
      </div>
      <span id={`${idPrefix}-registered-count`} className="mono an-note an-registered-count" role="status" aria-atomic="true" data-registered-count>
        {count}
      </span>
      <div ref={rowBox} id={rowsId} className="an-registered-rows">
        {matching.length === 0 ? (
          <span className="mono an-absent" data-registered-no-match>
            {`no loaded version matches "${filter.trim()}" · ${rows.length} loaded${more ? " · more pages on the server are not searched" : ""}`}
          </span>
        ) : (
          <div className="an-registered-window" role="list" aria-label="Registered versions">
            {shown.map((row, index) => (
              <div key={row.versionId ?? `absent-${row.index}`} role="listitem" aria-posinset={start + index + 1} aria-setsize={matching.length} className="an-registered-item">
                {renderRow(row)}
              </div>
            ))}
          </div>
        )}
        <div className="an-registered-foot">
          {/* Keep controls mounted and focusable at boundaries and after the last
              server page. These native controls also make the scroll region
              keyboard reachable when every row action is disabled. */}
          <button type="button" className="an-btn quiet" data-registered-previous aria-controls={rowsId} aria-disabled={!previous}
            title="previous window of matching loaded versions · no server read"
            onClick={() => { if (previous) setView({ scope: pages.scope, filter, start: start - REGISTERED_PAGE_SIZE }); }}>
            Previous
          </button>
          <button type="button" className="an-btn quiet" data-registered-next aria-controls={rowsId} aria-disabled={!next}
            title="next window of matching loaded versions · no server read"
            onClick={() => { if (next) setView({ scope: pages.scope, filter, start: start + REGISTERED_PAGE_SIZE }); }}>
            Next
          </button>
          <button type="button" className="an-btn quiet" data-registered-next-page aria-disabled={pages.pending || !more}
            aria-busy={pages.pending || undefined}
            title={more ? "reads one server page · appended in server order · use Next to browse loaded versions · nothing is created" : "no further server page published"}
            onClick={() => { if (!pages.pending && more) void pages.next(); }}>
            Read next server page
          </button>
          {pages.pending ? <span className="mono an-note" role="status">Reading the next server page…</span> : null}
          {pages.refusal ? (
            <span className="an-reason mono" role="alert" data-registered-page-refusal>
              {pages.refusal}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
