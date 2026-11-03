/**
 * AI Native Loop — 05 metric cells from the browser's own Research reads
 * (spec 05 §6, F-01 follow-up of S2-A1).
 *
 * The authority of a metric cell is the Research evidence read the reader is
 * allowed to make under their own ACL: `GET /api/v1/quantbt/runs/{id}/evidence`
 * (historical, the Evidence Hub) or `…/current-source/evidence` (the retained
 * lane), read through the existing Research clients, and the admitted
 * requested spec (`GET /api/v1/research/runs/{id}/requested-spec`) for the
 * window. This module turns those payloads into C06 cells:
 *
 *  - PRESENT `{ metric_id, value_decimal, unit, evidence_ref }`: the Hub's
 *    `value` string untouched, its `unit` as published, and an evidence ref in
 *    the wave-1 grammar `<run>@<revision>#<lane>/<registry>/<metric>`
 *    (`context/readers/evidence.ts` `evidenceRef`), so the browser and the
 *    agent name one value alike;
 *  - a typed absence `{ metric_id, native_reason_code, source_ref }` with the
 *    Hub's own availability state and reason (`PENDING_RUN_EVIDENCE`,
 *    `NOT_PUBLISHED`, `NOT_APPLICABLE` + its native reason), never a zero.
 *
 * What it never does: parse a decimal, convert a unit, sample or recompute a
 * series, or read one lane's payload as the other's.
 */

import type { CurrentSourceEvidence, CurrentSourceNotApplicable, EvidenceHub } from "../../../research/evidenceClient";
import { formatMetric, type MetricUnit } from "../../../research/researchFormat"; // S12-A3I
import type { AiNativeC06Value, ReadLane } from "../api/types";

/** One row of the dock's `QuantBT Results` panel. */
export interface ResultRow {
  key: string;
  label: string;
  value: string;
  /** A typed absence (drawn in the absent style), not a published value. */
  absent: boolean;
  title: string;
  /** The status row of a lane conflict (drawn in the bad tone, with its text). */
  conflict?: boolean;
  /** A PRESENT cell's evidence ref, drawn on its own full-width line under the value (BUG-1). */
  ref?: string;
  /**
   * The C06 value behind a metric cell, as read: `Save lesson` may cite it.
   * `null` on a metric cell that was not read (it cannot be cited); absent on
   * rows that are not metric cells.
   */
  c06?: AiNativeC06Value | null;
  /** S12-A3I (A3 §13.2): a PRESENT cell's reading formatted by its published unit, when that differs from the exact value; display only. */
  display?: string;
}

type HubAvailability = EvidenceHub["availability"];

/** Wave-1 grammar: which run, revision and lane a value came from. */
export function evidenceRefOf(runId: string, revision: string | null, lane: ReadLane, path: string): string {
  return `${runId}@${revision ?? "UNREVISIONED"}#${lane}/${path}`;
}

/** A Hub availability as a C06 absence: PENDING when the source says pending, NOT_APPLICABLE kept, otherwise NOT_PUBLISHED. */
function absenceOf(metricId: string, availability: HubAvailability, sourceRef: string): AiNativeC06Value {
  const reason = availability.reason_code;
  const state =
    availability.state === "NOT_APPLICABLE"
      ? "NOT_APPLICABLE"
      : availability.state === "PENDING_SOURCE_CALLBACK" || (reason !== null && reason.startsWith("PENDING"))
        ? "PENDING"
        : "NOT_PUBLISHED";
  return { state, metric_id: metricId, native_reason_code: reason ?? availability.state, source_ref: sourceRef };
}

/** One published metric (registry v1/v2 `metrics[]` or v3 `oos_performance.metrics[]`) as a C06 value. */
export function metricC06(
  metric: { key: string; unit: string; value: string | null; availability: HubAvailability },
  runId: string,
  revision: string | null,
  lane: ReadLane,
  registry: string,
): AiNativeC06Value {
  const ref = evidenceRefOf(runId, revision, lane, `${registry}/${metric.key}`);
  if (metric.availability.state === "AVAILABLE" && metric.value !== null) {
    return { state: "PRESENT", metric_id: metric.key, value_decimal: metric.value, unit: metric.unit, evidence_ref: ref };
  }
  return absenceOf(metric.key, metric.availability, ref);
}

/**
 * A C06 value as cell words, verbatim. PRESENT: `PRESENT · <value_decimal>
 * <unit> · <evidence_ref>`. PENDING: the native reason alone
 * (`PENDING_RUN_EVIDENCE`). NOT_PUBLISHED: `NOT_PUBLISHED`, plus the native
 * reason when it says more. NOT_APPLICABLE: `NOT_APPLICABLE · <native reason>`.
 */
export function c06Text(value: AiNativeC06Value): string {
  if (value.state === "PRESENT") return `PRESENT · ${value.value_decimal} ${value.unit} · ${value.evidence_ref}`;
  if (value.state === "PENDING") return value.native_reason_code;
  if (value.state === "NOT_PUBLISHED") return value.native_reason_code === "NOT_PUBLISHED" ? "NOT_PUBLISHED" : `NOT_PUBLISHED · ${value.native_reason_code}`;
  return `NOT_APPLICABLE · ${value.native_reason_code}`;
}

/** The cell's first line: `PRESENT · <value_decimal> <unit>` (the ref goes on its own line) or the absence words. */
export function c06CellText(value: AiNativeC06Value): string {
  return value.state === "PRESENT" ? `PRESENT · ${value.value_decimal} ${value.unit}` : c06Text(value);
}

// S12-A3I (A3 §13.2, DX-436 (3))
const FORMAT_UNITS: ReadonlySet<string> = new Set<MetricUnit>(["currency", "fraction", "count", "ratio", "bars", "seconds"]);

/**
 * A PRESENT value formatted by its published unit (Research's `formatMetric`), for reading beside the exact value, which stays
 * the cell's text and what a lesson cites. Null for an absence, a unit Research does not format, or a reading equal to the exact
 * string: no unit is guessed and no number is changed.
 */
export function c06Display(value: AiNativeC06Value): string | null {
  if (value.state !== "PRESENT") return null;
  const unit = value.unit.toLowerCase();
  if (!FORMAT_UNITS.has(unit)) return null;
  const shown = formatMetric(value.value_decimal, unit);
  return shown === null || shown === value.value_decimal ? null : shown;
}
// end S12-A3I

function c06Row(key: string, label: string, value: AiNativeC06Value): ResultRow {
  const display = c06Display(value); // S12-A3I
  return {
    key,
    label,
    value: c06CellText(value),
    ...(display !== null ? { display } : {}),
    ...(value.state === "PRESENT" ? { ref: value.evidence_ref } : {}),
    absent: value.state !== "PRESENT",
    title: value.state === "PRESENT" ? `C06 PRESENT · ${value.metric_id} · as the evidence read published it` : `native reason · ${value.native_reason_code} · ${value.source_ref}`,
    c06: value,
  };
}

/** A metric the read does not carry at all: `NOT_PUBLISHED`, no reason code invented. */
function missing(metricId: string, sourceRef: string): AiNativeC06Value {
  return { state: "NOT_PUBLISHED", metric_id: metricId, native_reason_code: "NOT_PUBLISHED", source_ref: sourceRef };
}

/** A missing metric's row, with why in the title (the read carries no such field). */
function missingRow(key: string, label: string, metricId: string, sourceRef: string, why: string): ResultRow {
  return { ...c06Row(key, label, missing(metricId, sourceRef)), title: why };
}

/** The metric cells of spec 05 §6 and the read they come from. */
export const HUB_CELLS: readonly { key: string; label: string; metric: string; registry: "metrics" | "oos_performance" }[] = [
  { key: "sharpe", label: "sharpe", metric: "OOS_SHARPE", registry: "oos_performance" },
  { key: "max_drawdown_fraction", label: "max_drawdown_fraction", metric: "MAX_DRAWDOWN_FRACTION", registry: "metrics" },
  { key: "TRADE_COUNT", label: "TRADE_COUNT · regimes", metric: "TRADE_COUNT", registry: "metrics" },
  { key: "decay", label: "decay", metric: "OOS_SHARPE_DECAY", registry: "oos_performance" },
];

/** The historical lane's rows from one Evidence Hub read (spec 05 §6, §8.4 dock). */
export function hubRows(hub: EvidenceHub, runId: string): ResultRow[] {
  const revision = hub.revision;
  const rows: ResultRow[] = HUB_CELLS.map((cell) => {
    const source = cell.registry === "metrics" ? hub.metrics : hub.oos_performance?.metrics ?? null;
    const ref = evidenceRefOf(runId, revision, "HISTORICAL", `${cell.registry}/${cell.metric}`);
    if (source === null) {
      return missingRow(cell.key, cell.label, cell.metric, ref, "this Hub publishes no oos_performance block");
    }
    const metric = (source as readonly { key: string; unit: string; value: string | null; availability: HubAvailability }[]).find((item) => item.key === cell.metric);
    if (!metric) return missingRow(cell.key, cell.label, cell.metric, ref, `the Hub registry carries no ${cell.metric}`);
    const row = c06Row(cell.key, cell.label, metricC06(metric, runId, revision, "HISTORICAL", cell.registry));
    /* TRADE_COUNT counts position regimes, never fills (UXB-T067): the Hub says so in count_semantics. */
    if (cell.key === "TRADE_COUNT" && metric && "count_semantics" in metric && metric.count_semantics) {
      row.title = `${row.title} · ${String(metric.count_semantics)}`;
    }
    return row;
  });

  /* WFO equity: the Hub's sampled OOS equity series link. Rendered by the Hub, never recomputed here (UXB-T068). */
  const equity = hub.series.find((link) => link.kind === "EQUITY_OOS") ?? null;
  const equityRef = evidenceRefOf(runId, revision, "HISTORICAL", "series/EQUITY_OOS");
  if (equity && equity.availability.state === "AVAILABLE") {
    rows.push({ key: "wfo_equity", label: "WFO equity", value: "series EQUITY_OOS · ≤ 192 · sampled · opens in Evidence Hub", absent: false, title: "render only · never recomputed from a sampled series" });
  } else {
    const absence = equity ? absenceOf("EQUITY_OOS", equity.availability, equityRef) : missing("EQUITY_OOS", equityRef);
    rows.push({ ...c06Row("wfo_equity", "WFO equity", absence), c06: undefined });
  }

  /* Claims: the native claim family and certificate, never upgraded. */
  const claim = hub.claim;
  rows.push({
    key: "claim_family",
    label: "claim_family",
    value: claim.availability.state === "AVAILABLE" ? claim.state : claim.availability.reason_code ?? claim.availability.state,
    absent: claim.availability.state !== "AVAILABLE" || claim.state === "NOT_PUBLISHED",
    title: "native claim state · never upgraded here",
  });
  const certificate = claim.methodology_certificate;
  rows.push({
    key: "certification",
    label: "certification",
    value: certificate.grade ? `${certificate.state} · grade ${certificate.grade}` : certificate.reason_code ? `${certificate.state} · ${certificate.reason_code}` : certificate.state,
    absent: certificate.state !== "ISSUED",
    title: "methodology certificate as the Hub published it",
  });
  rows.push(...executionRows(hub)); // S11-C4 (F5-18)
  return rows;
}

/** The current-source lane's rows from one retained-lane read: the passport, or the typed not-applicable answer. */
export function currentSourceRows(answer: CurrentSourceEvidence | CurrentSourceNotApplicable, runId: string): ResultRow[] {
  if (answer.schema_version === "research.current-source-not-applicable.v1") {
    const reason = answer.availability.reason_code;
    return HUB_CELLS.map((cell) =>
      c06Row(cell.key, cell.label, {
        state: "NOT_APPLICABLE",
        metric_id: cell.metric,
        native_reason_code: reason,
        source_ref: evidenceRefOf(runId, answer.revision, "CURRENT_SOURCE", cell.metric),
      }),
    );
  }
  const evidence = answer as CurrentSourceEvidence;
  const ref = (path: string) => evidenceRefOf(runId, evidence.revision, "CURRENT_SOURCE", path);
  // S11-C4 (F5-19): no unit is published on the passport or the v2 analytics; the value is shown with `unit not published` and is not citable.
  const v2 = (evidence as { summary_analytics_v2?: { metrics?: Record<string, { state: string; reason_code: string | null; value: string | null } | undefined> } }).summary_analytics_v2?.metrics ?? null;
  return [
    unitlessRow("sharpe", "sharpe", "OOS_SHARPE", v2?.sharpe ?? null, "summary_analytics_v2.metrics.sharpe", ref),
    unitlessRow("max_drawdown_fraction", "max_drawdown_fraction", "max_drawdown_fraction",
      { state: "AVAILABLE", reason_code: null, value: evidence.passport.max_drawdown_fraction }, "passport.max_drawdown_fraction", ref),
    missingRow("TRADE_COUNT", "TRADE_COUNT · regimes", "TRADE_COUNT", ref("passport"), "the current-source passport carries no trade count"),
    unitlessRow("decay", "decay", "OOS_SHARPE_DECAY", v2?.sharpe_decay ?? null, "summary_analytics_v2.metrics.sharpe_decay", ref),
    // end S11-C4
    {
      key: "claim_family",
      label: "claim_family",
      value: "see the current-source claim strip in Evidence Hub",
      absent: true,
      title: "the retained lane publishes a claim strip, not a claim family",
    },
  ];
}

// S11-C4 (F5-18, F5-19)
const UNIT_NOT_PUBLISHED = "unit not published";

/**
 * F5-18: notional unit and fill timing from the Hub's published
 * `core.native_execution` (`position_unit`, `target_notional`, `clock`,
 * `execution_route`), verbatim. The target notional's currency is not
 * published (named in the title, never guessed). A Hub without the block
 * keeps the typed absence and names the missing producer field.
 */
function executionRows(hub: EvidenceHub): ResultRow[] {
  const native = (hub.core as { native_execution?: { position_unit: string; target_notional: string; clock: string; execution_route: string } }).native_execution;
  if (!native) {
    const title = "source basis · not a verified fact (spec 05 §6) · core.native_execution not published by this Hub";
    return [
      { key: "notional_unit", label: "notional unit", value: "not measured · inferred", absent: true, title },
      { key: "fill_timing", label: "fill timing", value: "not measured · inferred", absent: true, title },
    ];
  }
  return [
    { key: "notional_unit", label: "notional unit", value: `${native.position_unit} · target notional ${native.target_notional}`, absent: false,
      title: "as the Hub published it · core.native_execution.position_unit and target_notional · the target notional's currency not published" },
    { key: "fill_timing", label: "fill timing", value: `${native.clock} · ${native.execution_route}`, absent: false,
      title: "as the Hub published it · core.native_execution.clock and execution_route" },
  ];
}

/**
 * F5-19: a current-source value the lane publishes without a unit: shown as
 * `<value> · unit not published` and not citable (`c06: null`); a fact that is
 * not AVAILABLE, or a field the read does not carry, is its typed absence.
 */
function unitlessRow(
  key: string, label: string, metricId: string, fact: { state: string; reason_code: string | null; value: string | null } | null, path: string, ref: (path: string) => string,
): ResultRow {
  if (fact === null) return missingRow(key, label, metricId, ref(path), `the current-source read carries no ${path}`);
  if (fact.state !== "AVAILABLE" || fact.value === null) {
    const reason = fact.reason_code ?? fact.state;
    return { ...c06Row(key, label, { state: fact.state === "NOT_APPLICABLE" ? "NOT_APPLICABLE" : "NOT_PUBLISHED", metric_id: metricId, native_reason_code: reason, source_ref: ref(path) }), c06: null };
  }
  return { key, label, value: `${fact.value} · ${UNIT_NOT_PUBLISHED}`, absent: false, c06: null,
    title: `as the current-source read published it · ${path} · ${UNIT_NOT_PUBLISHED} · not citable until the lane publishes a unit` };
}
// end S11-C4
