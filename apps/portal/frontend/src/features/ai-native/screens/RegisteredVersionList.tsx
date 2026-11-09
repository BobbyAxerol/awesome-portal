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
 *  - the list draws `REGISTERED_PAGE_SIZE` rows at a time (`Show more` reveals
 *    the next slice of what is already loaded); a filter narrows the loaded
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

export function registeredCountLine(input: { shown: number; matching: number; loaded: number; total: number | null; filter: string; more: boolean; pageCount: number }): string {
  const parts = [`showing ${input.shown} of ${input.matching}${input.filter ? " matching" : ""} · ${input.loaded} loaded`];
  parts.push(input.total === null ? "total not published" : `${input.total} registered in this workspace`);
  if (input.pageCount > 1) parts.push(`${input.pageCount} pages read`);
  if (input.more) parts.push("more on the server");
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
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(REGISTERED_PAGE_SIZE);
  const rows = useMemo(() => sources.registered.entries.map((entry, index) => registeredRowOf(entry, index)), [sources.registered.entries]);
  /* A page the person asked for is shown at once: the limit grows to the loaded length when the page count rises (never at mount). */
  const seenPages = useRef(pages.pageCount);
  useEffect(() => {
    if (pages.pageCount > seenPages.current) setLimit(rows.length);
    seenPages.current = pages.pageCount;
  }, [pages.pageCount, rows.length]);
  const needle = filter.trim().toLowerCase();
  const matching = useMemo(() => rows.filter((row) => matches(row, needle)), [rows, needle]);
  const shown = matching.slice(0, limit);
  const total = sources.registered.total;
  const more = sources.registered.next_cursor !== null;
  const allLoadedShown = shown.length === matching.length;
  const count = registeredCountLine({ shown: shown.length, matching: matching.length, loaded: rows.length, total, filter: needle, more, pageCount: pages.pageCount });
  const filterId = `${idPrefix}-registered-filter`;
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
            setFilter(event.target.value);
            setLimit(REGISTERED_PAGE_SIZE);
          }}
        />
      </div>
      <span id={`${idPrefix}-registered-count`} className="mono an-note an-registered-count" role="status" data-registered-count>
        {count}
      </span>
      {matching.length === 0 ? (
        <span className="mono an-absent" data-registered-no-match>
          {`no loaded version matches "${filter.trim()}" · ${rows.length} loaded${more ? " · more pages on the server are not searched" : ""}`}
        </span>
      ) : (
        <div className="an-registered-rows" role="list" aria-label="Registered versions">
          {shown.map((row) => (
            <div key={row.versionId ?? `absent-${row.index}`} role="listitem" className="an-registered-item">
              {renderRow(row)}
            </div>
          ))}
        </div>
      )}
      <div className="an-registered-foot">
        {!allLoadedShown ? (
          <button type="button" className="an-btn quiet" data-registered-show-more onClick={() => setLimit((value) => value + REGISTERED_PAGE_SIZE)}>
            {`Show ${Math.min(REGISTERED_PAGE_SIZE, matching.length - shown.length)} more`}
          </button>
        ) : null}
        {allLoadedShown && more ? (
          <button
            type="button"
            className="an-btn quiet"
            data-registered-next-page
            disabled={pages.pending}
            aria-busy={pages.pending || undefined}
            title="reads the next page of registered versions · appended in the server's order · nothing is created"
            onClick={() => void pages.next()}
          >
            {pages.pending ? "Reading the next page…" : "Next page"}
          </button>
        ) : null}
        {pages.refusal ? (
          <span className="an-reason mono" role="alert" data-registered-page-refusal>
            {pages.refusal}
          </span>
        ) : null}
      </div>
    </div>
  );
}
