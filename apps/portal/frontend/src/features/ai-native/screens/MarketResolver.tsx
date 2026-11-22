/**
 * AI Native Loop — 02 data context resolver (spec 02 §2 "Selected candle
 * analysis", §7 Data; S3_COMMON DX-92; `POST market-context/resolve`).
 *
 * The reader names where the bars come from — the labelled synthetic fixture,
 * a venue, or a dataset of the Research catalog (its closed bars, read at the
 * source revision the resolve pins, A3 U-R5) — the
 * symbol, the timeframe and the UTC range `[start inclusive, end exclusive)`.
 * Resolve asks the server for a binding (`mkt_…`); the screen pins it as the
 * session's `MARKET` ref through `context.update`, or carries it as the first
 * Send's initial context when there is no session yet. An alpha is never
 * asked for (UXB-T003).
 *
 * A `409 MARKET_RANGE_UNAVAILABLE` names the available range: the card shows
 * it and offers to copy it into the inputs; nothing is resolved until the
 * reader presses Resolve again (spec 02 §9 "data gap / short history → other
 * range with consent").
 *
 * S12-P7 (DX-335, walk-through #1): a refused resolve is said for the source
 * the reader chose — that source, the server's code verbatim, its own words
 * and the request id. The "choose a VENUE or FIXTURE context" sentence is the
 * answer to a DATASET choice only; a FIXTURE or VENUE refusal never reads it.
 *
 * What the card never does: invent a range, fill a gap, read bars, or keep a
 * binding anywhere but the server and the session's pins.
 */

import { useId, useState } from "react";

import type { DatasetCatalog } from "../../../research/datasetClient";
import { analysisApi, analysisDetails } from "../api/analysisClient";
import { newClientKey } from "../api/aiNativeClient";
import { toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import type { AiNativeMarketBinding, AiNativeMarketResolveRequest, AiNativeMarketTimeframe, AiNativeUtcRange } from "../api/types";
import { parseUtcInput, rangeText, utcText } from "../state/writeIndicator";

/** S12-P10: also the options of the chart's Timeframe switch on 02. */
export const TIMEFRAMES: readonly AiNativeMarketTimeframe[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"];
const SOURCES = [
  { id: "FIXTURE", label: "fixture · synthetic bars" },
  { id: "VENUE:BINANCE", label: "venue · BINANCE" },
  { id: "VENUE:OKX", label: "venue · OKX" },
] as const;

// S12-P7 (DX-335)
/** The words of a source choice (`fixture · synthetic bars`, `venue · BINANCE`, `dataset · <id>`). */
export function sourceChoiceText(source: string): string {
  if (source.startsWith("DATASET:")) return `dataset · ${source.slice("DATASET:".length)}`;
  return SOURCES.find((option) => option.id === source)?.label ?? source;
}

/**
 * The refusal of one resolve, for the source it was asked for: `head` follows
 * `not resolved · `, `detail` carries what the server sent (code when the head
 * does not already name it, its sentence, the request id). Range and transport
 * refusals keep their fixed sentence; a DATASET refusal keeps the
 * VENUE-or-FIXTURE sentence; any other code reads `<source> · <CODE>`.
 */
export function resolveRefusalText(refusal: AiNativeRefusal, source: string): { head: string; detail: string | null } {
  const dataset = source.startsWith("DATASET:");
  const fixed = refusal.code === null || refusal.code === "MARKET_RANGE_UNAVAILABLE" || (dataset && refusal.code === "MARKET_BINDING_NOT_RESOLVABLE");
  const head = fixed ? refusal.message : `${sourceChoiceText(source)} · ${refusal.code}`;
  const parts = [fixed ? refusal.code : null, refusal.detail, refusal.requestId ? `request_id ${refusal.requestId}` : null].filter((part): part is string => Boolean(part));
  return { head, detail: parts.length > 0 ? parts.join(" · ") : null };
}
// end S12-P7

/** The fixture snapshot's slots in the hi-fi (`fixture-600 · seed 20261008`, 1h from 2024-02-01T00:00Z): the first suggestion only. */
const SUGGESTED = { start: "2024-02-01T00:00Z", end: "2024-02-26T00:00Z" };

export function MarketResolver({
  catalog,
  current,
  onResolved,
  onCancel,
}: {
  catalog: DatasetCatalog | null;
  /** The binding on the chart, when there is one (`Change data`). */
  current: AiNativeMarketBinding | null;
  onResolved: (binding: AiNativeMarketBinding) => void;
  onCancel: (() => void) | null;
}) {
  const [source, setSource] = useState<string>(current ? (current.source_kind === "VENUE" ? `VENUE:${current.venue}` : current.source_kind === "DATASET" ? `DATASET:${current.dataset_id}` : "FIXTURE") : "FIXTURE");
  const [symbol, setSymbol] = useState(current?.symbol ?? "BTCUSDT");
  const [timeframe, setTimeframe] = useState<AiNativeMarketTimeframe>(current?.timeframe ?? "1h");
  const [start, setStart] = useState(current ? utcText(current.range.start_inclusive_utc_ms) : SUGGESTED.start);
  const [end, setEnd] = useState(current ? utcText(current.range.end_exclusive_utc_ms) : SUGGESTED.end);
  const [blocked, setBlocked] = useState<string | null>(null);
  /* S12-P7 (DX-335): the refusal keeps the source it was asked for; changing the source drops it. */
  const [refusal, setRefusal] = useState<{ refusal: AiNativeRefusal; source: string } | null>(null);
  const [available, setAvailable] = useState<AiNativeUtcRange | null>(null);
  const [pending, setPending] = useState(false);
  /* One key per filled form: a resend after a dropped answer replays the same binding. */
  const [idempotencyKey, setIdempotencyKey] = useState(newClientKey);
  const reasonId = useId();

  const edit = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setIdempotencyKey(newClientKey());
  };

  const resolve = async () => {
    setRefusal(null);
    setAvailable(null);
    const from = parseUtcInput(start);
    const to = parseUtcInput(end);
    if (from === null || to === null) {
      setBlocked("range start and end are UTC minutes · YYYY-MM-DDTHH:MMZ");
      return;
    }
    if (to <= from) {
      setBlocked("the range ends after it starts");
      return;
    }
    if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(symbol.trim())) {
      setBlocked("symbol in capitals · BTCUSDT");
      return;
    }
    setBlocked(null);
    const [kind, name] = source.split(":") as [string, string | undefined];
    const body: AiNativeMarketResolveRequest = {
      source_kind: kind === "VENUE" ? "VENUE" : kind === "DATASET" ? "DATASET" : "FIXTURE",
      ...(kind === "VENUE" && name ? { venue: name as AiNativeMarketResolveRequest["venue"] } : {}),
      ...(kind === "DATASET" && name ? { dataset_id: source.slice("DATASET:".length) } : {}),
      symbol: symbol.trim(),
      timeframe,
      range: { start_inclusive_utc_ms: from, end_exclusive_utc_ms: to },
      idempotency_key: idempotencyKey,
    };
    setPending(true);
    try {
      onResolved(await analysisApi.resolve(body));
    } catch (error) {
      setRefusal({ refusal: toAiNativeRefusal(error), source });
      setAvailable(analysisDetails(error)?.available_range ?? null);
    } finally {
      setPending(false);
    }
  };

  const refusalText = refusal ? resolveRefusalText(refusal.refusal, refusal.source) : null; // S12-P7 (DX-335)

  return (
    <form
      className="an-card an-resolver"
      aria-label="Data context"
      data-market-resolver
      onSubmit={(event) => {
        event.preventDefault();
        void resolve();
      }}
    >
      <div className="an-card-head">
        <span className="an-lbl">Data context</span>
        <span className="mono an-note">market-context/resolve · no alpha needed</span>
      </div>
      <div className="an-resolver-grid">
        <label className="an-lesson-field">
          <span className="an-lbl">source</span>
          <select
            className="mono"
            value={source}
            onChange={(event) => {
              edit(setSource)(event.target.value);
              /* S12-P7 (DX-335): another source is another question; the old refusal and range do not speak for it. */
              setRefusal(null);
              setAvailable(null);
            }}
          >
            {SOURCES.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
            {(catalog?.datasets ?? []).map((dataset) => (
              <option key={dataset.dataset_id} value={`DATASET:${dataset.dataset_id}`}>
                dataset · {dataset.dataset_id}
              </option>
            ))}
          </select>
        </label>
        <label className="an-lesson-field">
          <span className="an-lbl">symbol</span>
          <input className="mono" value={symbol} onChange={(event) => edit(setSymbol)(event.target.value)} />
        </label>
        <label className="an-lesson-field">
          <span className="an-lbl">timeframe</span>
          <select className="mono" value={timeframe} onChange={(event) => edit(setTimeframe)(event.target.value as AiNativeMarketTimeframe)}>
            {TIMEFRAMES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label className="an-lesson-field">
          <span className="an-lbl">start · inclusive · UTC</span>
          <input className="mono" value={start} aria-describedby={blocked ? reasonId : undefined} onChange={(event) => edit(setStart)(event.target.value)} />
        </label>
        <label className="an-lesson-field">
          <span className="an-lbl">end · exclusive · UTC</span>
          <input className="mono" value={end} aria-describedby={blocked ? reasonId : undefined} onChange={(event) => edit(setEnd)(event.target.value)} />
        </label>
      </div>
      <span className="mono an-note">
        {source === "FIXTURE"
          ? "fixture bars are synthetic · labelled FIXTURE on every bar · never market history"
          : source.startsWith("DATASET:")
            ? "dataset bars as the Research source publishes them · closed bars only · gaps listed, never filled · read at the revision this resolve pins"
            : "venue bars as the venue publishes them · bounded history · gaps listed, never filled"}
      </span>
      {blocked ? (
        <div id={reasonId} className="an-reason mono" role="alert" data-resolver-blocked>
          {blocked}
        </div>
      ) : null}
      {refusal && refusalText ? (
        <div className="an-reason mono" role="alert" data-resolver-refusal={refusal.refusal.code ?? ""}>
          {/* S12-P7 (DX-335): the chosen source, the code verbatim, then the server's words and request id. */}
          <span>not resolved · {refusalText.head}</span>
          {refusalText.detail ? <span className="an-note" data-resolver-refusal-detail>{` · ${refusalText.detail}`}</span> : null}
        </div>
      ) : null}
      {available ? (
        <div className="mono an-note" data-available-range>
          available range · {rangeText(available)}{" "}
          <button
            type="button"
            className="an-btn quiet"
            title="copies the available range into the inputs · nothing is resolved until you press Resolve"
            onClick={() => {
              setStart(utcText(available.start_inclusive_utc_ms));
              setEnd(utcText(available.end_exclusive_utc_ms));
              setIdempotencyKey(newClientKey());
              setAvailable(null);
              setRefusal(null);
            }}
          >
            Use the available range
          </button>
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="submit" className="an-btn primary" disabled={pending} aria-busy={pending || undefined} title="market-context/resolve · a binding with range, clock, snapshot and gaps · no alpha">
          Resolve
        </button>
        {onCancel ? (
          <button type="button" className="an-btn quiet" onClick={onCancel}>
            Keep current data
          </button>
        ) : null}
      </div>
    </form>
  );
}
