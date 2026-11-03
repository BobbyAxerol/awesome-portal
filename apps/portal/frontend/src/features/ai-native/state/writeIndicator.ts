/**
 * AI Native Loop — 02 Write indicator, Path B selectors (pure; spec 02 §3
 * Path B, §4, §5, §6, §9; S3_COMMON DX-91…DX-99; S3-B1 as built).
 *
 * Screen 02 in S3 reads the market context the session pins (`MARKET`
 * binding), one bounded bars page of it, the range the reader asked about
 * (a `UI_SELECTION` pin) and the session's analyses (attempts, artifacts,
 * usage vs estimate, coverage, episode sets). These functions turn those
 * server facts into the words of the screen. They never compute a statistic,
 * never round or format a value, and never call an attempt RUNNING before
 * the server reported RUNNING.
 *
 * Numbers: every count, byte, millisecond and price is printed as the server
 * sent it (`String(n)` of an integer, decimal strings untouched). The only
 * numeric reading here is `plotOf`, which turns the x / y cells a PLOT_SPEC
 * names into line geometry (never a printed value; the printed texts stay the
 * row's own cells, and a null y stays a gap).
 *
 * The range ref is this screen's own grammar, pinned through `context.update`
 * and read back after a reload: `range:<binding_ref>:<start_inclusive_utc_ms>:
 * <end_exclusive_utc_ms>`. The binding names the snapshot, so the range is
 * stable against the same bars; the `#index` alias is display only.
 *
 * What this module never does: parse a server id or cursor, read an attempt
 * status out of a sentence, merge two attempts' artifacts, or turn a missing
 * value (`return: null`, `usage: null`, no cursor) into `0`.
 */

import type {
  AiNativeAnalysis,
  AiNativeAnalysisAttempt,
  AiNativeAnalysisEnforcementState,
  AiNativeAnalysisKind,
  AiNativeAnalysisSpec,
  AiNativeAnalysisStatus,
  AiNativeArtifactManifest,
  AiNativeArtifactRow,
  AiNativeBar,
  AiNativeCandleFeature,
  AiNativeComputeAxis,
  AiNativeEpisodePredicate,
  AiNativeExposure,
  AiNativeMarketBinding,
  AiNativeMarketResolveRequest, // S12-P10
  AiNativeMarketTimeframe, // S12-P10
  AiNativeObservationCreateRequest,
  AiNativePlotSpecRow,
  AiNativePredicateOp,
  AiNativeUtcRange,
  ContextRef,
  EvidenceSourceKind,
} from "../api/types";
import { ALPHA_IMPORT_PATH } from "../routes";
import type { ActivityRow, ChipTone } from "./axes";
import { exposureSummary, LESSON_NO_ALPHA, LESSON_NO_ASSERTION } from "./readResults";

/* ------------------------------------------------- spec 02 §8.4 verbatim */

export const SCREEN_TITLE = "Write indicator";
export const SCREEN_TITLE_RANGE = "Ask about a range";
export const CTA_LABEL = "Apply change";
// S4-A1: the CTA title and its disabled reasons are composed by `pathAView` (state/drafts.ts) from the proposal axis.
export const COLD_HEAD = "source UNBOUND · no source pinned · chat and analysis work without one";
export const COLD_LINES = [
  "an E1 analysis needs data only · no alpha, no registry entry, no signal_notional",
  "nothing is written until you pick or create a source",
] as const;
export const COLD_TITLES = {
  blank: "starts an empty workspace draft · provenance kept · nothing registered",
  template: "creates a workspace draft from sma-regime-example 1.1.0 · provenance kept", // A3-C (F10a): the weight template
  pick: "opens the source picker · registered sources open read-only",
  import: ALPHA_IMPORT_PATH,
} as const;
/** DX-99 / DX-86: a control that exists on the page but not in this wave, disabled with its typed reason. */
export const NOT_IN_WAVE = "NOT_AVAILABLE_IN_WAVE";
// S11-B1 (BR-115, F7-15): Path B `Draft a source from this` (AnalysisCard) is `drafts.create` with an ANALYSIS origin citing one
// SUCCEEDED / PARTIAL attempt; the S10 closed reason (DRAFTS_IN_S4) is gone. The server checks the analysis permission again.
export const DRAFT_FROM_ANALYSIS = "Draft a source from this";
export function draftFromAnalysisTitle(analysisId: string, ordinal: number): string {
  return `drafts.create · cites ${analysisId} attempt ${ordinal} · definition copied as comments · write ALPHA_CONTRACT yourself · nothing registered`;
}
export function draftFromAnalysisNotCitable(ordinal: number, status: string): string {
  return `attempt ${ordinal} is ${status} · only a SUCCEEDED or PARTIAL attempt can start a draft`;
}
export const DRAFT_FROM_ANALYSIS_UNWIRED = "drafts.create is not offered on this view";
// end S11-B1
export const DOCK_STATUS_UNBOUND = "source UNBOUND · no draft";
export const INPUTS_NA = "Inputs · NOT_APPLICABLE · no source pinned";
export const PLOTS_NA = "plot binding · NOT_APPLICABLE · no source pinned";
export const CONSOLE_HEAD = "published log only · source has no IO";
export const CONSOLE_PREVIEW = "preview · UNBOUND · no source";
export const CONSOLE_PARSE = "parse · NOT_RUN · Check runs on 03";
// S4-A1: the dock toolbar (Check, Update chart, Review changes, Run with QuantBT) is drawn by `usePathA` (screens/WritePathA.tsx).
export const FIXTURE_BADGE = "FIXTURE BARS · synthetic";
export const NEXT_STUDY = "Next: test the claim, or pick a source to build";
export const NEXT_AGENT = "Next: test the claim → 03 Refine";
export const NEXT_PAGE_REST = "Next: page the rest or test a claim → 03 Refine";
export const NO_CURSOR = "no cursor · every match is already returned";
export const TIMED_OUT_CHIP = "analysis timed out";
export const TRUNCATED_CHIP = "output truncated";
export const RESOURCE_REASON = "RESOURCE_UNAVAILABLE · queue or rescope";
export const RERUN_LABEL = "Rerun · same binding";
// S10-A1 (BR-43 / DX-294): cancel the newest attempt of an analysis; the server answers, the card shows its document.
export const CANCEL_ANALYSIS_LABEL = "Cancel analysis";
export const CANCEL_ANALYSIS_TITLE = "cancels the newest attempt · a queued one never runs · a running one is stopped by the runner · earlier output kept";
export const CANCEL_ANALYSIS_IDLE = "no queued or running attempt · nothing to cancel";

/** The receipt line of a cancel, verbatim outcome first; the card's status chip is the server's document, not this line. */
export function cancelOutcomeText(result: { outcome: string; attempt_ordinal: number; replayed: boolean }): string {
  const words =
    result.outcome === "CANCELLED"
      ? "the queued attempt will not run · its slot is released"
      : result.outcome === "CANCEL_REQUESTED"
        ? "stop sent to the runner · the attempt ends when the worker reports it"
        : result.outcome === "ALREADY_CANCELLED"
          ? "already cancelled · nothing changed"
          : "outcome not supported by this client · read the card status";
  return `${result.outcome} · attempt ${result.attempt_ordinal} · ${words}${result.replayed ? " · replayed" : ""}`;
}
// end S10-A1
export const LEVEL_E1 = "E1 · exploratory analysis";
export const AUTHORITY_E1 = "Exploratory analysis";
export const SOURCE_NOT_NEEDED = "UNBOUND · not needed for E1";
export const SYNTHETIC_NOT_SHOWN = "synthetic · not shown";
export const INTRABAR_UNKNOWN = "UNKNOWN_NOT_ASSUMED";
export const PROBE_REASON = "SOURCE_UNBOUND · no source pinned";
// S5-A1: `Quick QuantBT probe` is enabled only with a registered version (the session draft's registration receipt) and the session's `experiments.prepare` affordance.
export const PROBE_PREPARING = "preparing · one experiment per click";
export const PROBE_NOT_OFFERED = "NOT_ENABLED · experiments.prepare is not offered in this session";
// end S5-A1

/** The nine conversation actions (spec 02 §8.4 Actions, hi-fi `ACTIONS`): label → what it does. */
export const ACTION_TITLES = {
  test: "hypothesis + competing explanations + cheapest test · no QuantBT run",
  analyze: "bounded scratchpad analysis · artifact + receipt · analysis.execute",
  probe: "prepares a probe on the same binding · approval shown first",
  counter: "lists episodes that break the claim · selection published",
  compare: "checks comparability first · shows what differs",
  keep: "pins an invariant · opens a branch, nothing executed",
  batch: "approves the fixed child experiments under one budget",
  verify: "opens New Run with inherited context · you review the protocol",
  lesson: "saves a sourced observation · research.record_finding · AI text is not a fact",
} as const;

/* ------------------------------------------------------- time and ranges */

/** UTC ms as `YYYY-MM-DDTHH:MMZ` (spec 02 RANGE form). Exact: the Date ISO form cut at the minute, no locale. */
export function utcText(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16)}Z`;
}

/** `[start, end)` in the spec's RANGE form. */
export function rangeText(range: AiNativeUtcRange): string {
  return `[${utcText(range.start_inclusive_utc_ms)}, ${utcText(range.end_exclusive_utc_ms)})`;
}

/** The short selection label (spec `SEL`): `MM-DD HH:MMZ → MM-DD HH:MMZ`. */
export function rangeShort(range: AiNativeUtcRange): string {
  const part = (at: number) => `${utcText(at).slice(5, 10)} ${utcText(at).slice(11)}`;
  return `${part(range.start_inclusive_utc_ms)} → ${part(range.end_exclusive_utc_ms)}`;
}

const UTC_INPUT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;

/** A typed UTC minute (`2024-02-01T00:00Z`) as ms, or null when it is not one. Input reading, never display. */
export function parseUtcInput(text: string): number | null {
  const value = text.trim();
  if (!UTC_INPUT.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/** The bars of a page that open inside `[start, end)`. */
export function barsInRange(bars: readonly AiNativeBar[], range: AiNativeUtcRange): AiNativeBar[] {
  return bars.filter((bar) => bar.t_open_utc_ms >= range.start_inclusive_utc_ms && bar.t_open_utc_ms < range.end_exclusive_utc_ms);
}

/* --------------------------------------------------------------- pins */

const RANGE_PREFIX = "range:";

/** The market binding the session pins (the last MARKET ref), or null. */
export function pinnedMarketOf(pins: readonly ContextRef[] | null | undefined): string | null {
  if (!pins) return null;
  const markets = pins.filter((pin) => pin.ref_kind === "MARKET");
  return markets.length > 0 ? markets[markets.length - 1].ref : null;
}

/** The UI_SELECTION ref of an asked range on one binding (this screen's own grammar). */
export function rangeRef(bindingRef: string, range: AiNativeUtcRange): ContextRef {
  return { ref_kind: "UI_SELECTION", ref: `${RANGE_PREFIX}${bindingRef}:${range.start_inclusive_utc_ms}:${range.end_exclusive_utc_ms}` };
}

function rangeOfRef(ref: ContextRef, bindingRef: string): AiNativeUtcRange | null {
  if (ref.ref_kind !== "UI_SELECTION" || !ref.ref.startsWith(`${RANGE_PREFIX}${bindingRef}:`)) return null;
  const tail = ref.ref.slice(RANGE_PREFIX.length + bindingRef.length + 1).split(":");
  if (tail.length !== 2 || !/^\d{1,16}$/.test(tail[0]) || !/^\d{1,16}$/.test(tail[1])) return null;
  const start = Number(tail[0]);
  const end = Number(tail[1]);
  return end > start ? { start_inclusive_utc_ms: start, end_exclusive_utc_ms: end } : null;
}

/** The asked range the session pins for this binding (the last one), or null. A range of another binding is ignored. */
export function pinnedRangeOf(pins: readonly ContextRef[] | null | undefined, bindingRef: string | null): AiNativeUtcRange | null {
  if (!pins || bindingRef === null) return null;
  let found: AiNativeUtcRange | null = null;
  for (const pin of pins) found = rangeOfRef(pin, bindingRef) ?? found;
  return found;
}

function isRangePin(pin: ContextRef): boolean {
  return pin.ref_kind === "UI_SELECTION" && pin.ref.startsWith(RANGE_PREFIX);
}

/** Pin a new binding: the old MARKET pins and every asked range go (a range belongs to its binding). */
export function marketPinPatch(pins: readonly ContextRef[], bindingRef: string): { pin: ContextRef[]; unpin: ContextRef[] } | null {
  if (pinnedMarketOf(pins) === bindingRef && pins.filter((pin) => pin.ref_kind === "MARKET").length === 1) return null;
  return {
    pin: [{ ref_kind: "MARKET", ref: bindingRef }],
    unpin: pins.filter((pin) => (pin.ref_kind === "MARKET" && pin.ref !== bindingRef) || isRangePin(pin)),
  };
}

// S12-P10 (A2 §9.9, QF-SH-27)
/**
 * The pinned binding at another timeframe, as a resolve request: its own source, venue or dataset, symbol, UTC range,
 * cutoff and label — only the timeframe is the reader's pick. Nothing is invented; the server answers or refuses.
 */
export function timeframeResolveRequest(binding: AiNativeMarketBinding, timeframe: AiNativeMarketTimeframe, idempotencyKey: string): AiNativeMarketResolveRequest {
  return {
    source_kind: binding.source_kind,
    ...(binding.venue !== null ? { venue: binding.venue } : {}),
    ...(binding.dataset_id !== null ? { dataset_id: binding.dataset_id } : {}),
    symbol: binding.symbol,
    timeframe,
    range: { start_inclusive_utc_ms: binding.range.start_inclusive_utc_ms, end_exclusive_utc_ms: binding.range.end_exclusive_utc_ms },
    ...(binding.cutoff_utc_ms !== null ? { cutoff_utc_ms: binding.cutoff_utc_ms } : {}),
    ...(binding.selection_label !== null ? { selection_label: binding.selection_label } : {}),
    idempotency_key: idempotencyKey,
  };
}
// end S12-P10

/** Pin (or clear, with `null`) the asked range of the pinned binding. */
export function rangePinPatch(pins: readonly ContextRef[], next: ContextRef | null): { pin: ContextRef[]; unpin: ContextRef[] } | null {
  const old = pins.filter(isRangePin).filter((pin) => next === null || pin.ref !== next.ref);
  const already = next !== null && pins.some((pin) => pin.ref_kind === next.ref_kind && pin.ref === next.ref);
  if (old.length === 0 && (next === null || already)) return null;
  return { pin: next !== null && !already ? [next] : [], unpin: old };
}

/* ------------------------------------------------------------ binding words */

/** Where the bars come from, in words (`fixture-600 · seed 20261008`, `BINANCE`, the dataset id). */
export function bindingSourceText(binding: AiNativeMarketBinding): string {
  if (binding.source_kind === "FIXTURE") return binding.snapshot.ref;
  if (binding.source_kind === "VENUE") return binding.venue ?? "venue not published";
  return binding.dataset_id ?? "dataset not published";
}

/**
 * A3 U-R5: whether this deployment reads the binding's bars. A DATASET binding is readable once its resolve pinned the
 * source revision (`researchDatasetBarsV1`, snapshot digest); one bound before bars were readable stays metadata only.
 */
export function barsReadable(binding: AiNativeMarketBinding): boolean {
  return binding.source_kind !== "DATASET" || (binding.snapshot.digest !== null && binding.resolver.operation_ids.includes("researchDatasetBarsV1"));
}

// S12-P19 (D2): a DATASET binding with no readable bars has no bars query at all, so "reading bars…" would never end; every chart surface says this instead.
export const DATASET_ONLY_CHIP = "chart · dataset metadata only · bars are not read here";
export function datasetOnlyText(datasetId: string | null | undefined): string {
  return `dataset metadata only · ${datasetId ?? "dataset not published"} · bars are not read here`;
}
// end S12-P19

/** `fixture bars` / `venue bars` / `dataset bars` / `dataset metadata only` (a DATASET binding without a pinned revision, A3 U-R5). */
export function barsKindText(binding: AiNativeMarketBinding): string {
  return binding.source_kind === "FIXTURE" ? "fixture bars" : binding.source_kind === "VENUE" ? "venue bars" : barsReadable(binding) ? "dataset bars" : "dataset metadata only";
}

// S12-P7 (DX-335, walk-through #19)
/**
 * One reading of the session's pinned MARKET ref for every place that says
 * what data the next turn reads (01 header, source bar, Layers): none pinned,
 * pinned but not resolved yet (the binding read has not answered), resolved
 * (the binding read answered for that ref), or refused (the read answered a
 * refusal; its code is kept). Never resolved from the pin alone.
 */
export type MarketPinView =
  | { state: "NONE" }
  | { state: "PINNED" | "REFUSED"; ref: string; text: string }
  | { state: "RESOLVED"; ref: string; binding: AiNativeMarketBinding; text: string };

export function marketPinView(ref: string | null, binding: AiNativeMarketBinding | null, refusal: { code: string | null; message: string } | null): MarketPinView {
  if (ref === null) return { state: "NONE" };
  if (binding !== null && binding.binding_ref === ref) return { state: "RESOLVED", ref, binding, text: `${binding.symbol} ${binding.timeframe} · ${barsKindText(binding)} · MARKET ${ref}` };
  if (refusal !== null) return { state: "REFUSED", ref, text: `MARKET ${ref} · pinned · not resolved · ${refusal.code ?? refusal.message}` };
  return { state: "PINNED", ref, text: `MARKET ${ref} · pinned · not resolved yet` };
}
// end S12-P7

/** The composed identity line (spec 02 §8.4: `source UNBOUND · crypto-binance-1m · BTCUSDT 1h · fixture bars · no source needed for analysis`). */
export function identityText(binding: AiNativeMarketBinding | null): string {
  if (binding === null) return "· data UNBOUND · no market context · chat works without one";
  return `· ${bindingSourceText(binding)} · ${binding.symbol} ${binding.timeframe} · ${barsKindText(binding)} · no source needed for analysis`;
}

/** `@chart → BTCUSDT 1h · candles only · fixture bars` (spec 02 chips), or the typed absence. */
export function chartChipTitle(binding: AiNativeMarketBinding | null): string {
  return binding ? `@chart → ${binding.symbol} ${binding.timeframe} · candles only · ${barsKindText(binding)}` : "@chart · UNBOUND · no market context resolved";
}

/** `@selected-range → RANGE · <n> bars · snapshot <ref> · display only`. */
export function rangeChipTitle(range: AiNativeUtcRange | null, bars: number | null, binding: AiNativeMarketBinding | null): string {
  if (range === null || binding === null) return "@selected-range · no selection";
  return `@selected-range → ${rangeText(range)} · ${bars === null ? "bars not read" : `${bars} bars`} · snapshot ${binding.snapshot.ref} · display only`;
}

/* ------------------------------------------------------------- analyses */

export const TERMINAL: ReadonlySet<AiNativeAnalysisStatus> = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);

/** The newest attempt (highest ordinal), or null when the server listed none. */
export function latestAttempt(analysis: AiNativeAnalysis): AiNativeAnalysisAttempt | null {
  let latest: AiNativeAnalysisAttempt | null = null;
  for (const attempt of analysis.attempts) if (latest === null || attempt.ordinal > latest.ordinal) latest = attempt;
  return latest;
}

/** Poll while the newest attempt is QUEUED or RUNNING (BR-40: there is no SSE for analysis transitions). */
export function isActive(analysis: AiNativeAnalysis | null | undefined): boolean {
  if (!analysis) return false;
  const attempt = latestAttempt(analysis);
  return !TERMINAL.has(attempt?.status ?? analysis.status);
}

/** Poll back-off: 1 s, 2 s, 4 s, then every 5 s while the answer does not change; a change starts at 1 s again. */
export function pollDelay(unchanged: number): number {
  return Math.min(5000, 1000 * 2 ** Math.max(0, Math.min(unchanged, 3)));
}

export const STATUS_TONE: Record<AiNativeAnalysisStatus, ChipTone> = {
  QUEUED: "grey",
  RUNNING: "teal",
  SUCCEEDED: "green",
  PARTIAL: "gold",
  FAILED: "red",
  TIMED_OUT: "red",
  CANCELLED: "grey",
};

/** The artifacts of the newest attempt only: a rerun keeps the old ones, and they stay with their own attempt. */
export function currentArtifacts(analysis: AiNativeAnalysis): AiNativeArtifactManifest[] {
  const attempt = latestAttempt(analysis);
  return attempt === null ? analysis.artifacts : analysis.artifacts.filter((artifact) => artifact.attempt_id === attempt.attempt_id);
}

/** Timed out and truncated are two different facts (spec 02 §9), each with its own chip; queued names its position. */
export function attemptChips(analysis: AiNativeAnalysis): { label: string; tone: ChipTone; title: string }[] {
  const attempt = latestAttempt(analysis);
  const status = attempt?.status ?? analysis.status;
  const chips: { label: string; tone: ChipTone; title: string }[] = [];
  if (status === "QUEUED") {
    chips.push({
      label: attempt?.queue_position != null ? `queued · position ${attempt.queue_position}` : "queued",
      tone: "grey",
      title: attempt?.reservation_ref ? `reservation ${attempt.reservation_ref} · not running until the runner reports RUNNING` : "waiting for a runner · not running until the runner reports RUNNING",
    });
  }
  if (status === "TIMED_OUT") {
    chips.push({
      label: TIMED_OUT_CHIP,
      tone: "red",
      title: `analysis timed out · ${attempt?.terminal_reason ?? "reason not published"} · rescope the scan, rerun with the same binding`,
    });
  }
  const truncated = status === "PARTIAL" || currentArtifacts(analysis).some((artifact) => artifact.truncated);
  if (truncated && status !== "TIMED_OUT") {
    chips.push({ label: TRUNCATED_CHIP, tone: "gold", title: "output truncated · scan finished · rows past the cap not returned · page with the next cursor" });
  }
  return chips;
}

const FEATURE_WINDOW = (predicate: AiNativeEpisodePredicate) => (predicate.params?.window !== undefined ? ` · window ${predicate.params.window}` : "");

function predicateText(predicate: AiNativeEpisodePredicate): string {
  return `${predicate.feature} ${predicate.op} ${predicate.value}${FEATURE_WINDOW(predicate)}`;
}

/** The declared definition in words (kind version + parameters as sent). */
export function definitionText(spec: AiNativeAnalysisSpec): string {
  switch (spec.kind) {
    case "EPISODES":
      return `${spec.definition_version} · ${predicateText(spec.parameters.predicate)} · ${spec.parameters.overlap_policy}${spec.parameters.horizon_bars !== null ? ` · horizon ${spec.parameters.horizon_bars} bars` : ""}`;
    case "EVENT_STUDY":
      return `${spec.definition_version} · ${predicateText(spec.parameters.predicate)} · horizon ${spec.parameters.horizon_bars} bars · pre ${spec.parameters.pre_bars} bars · ${spec.parameters.price_definition}`;
    case "CANDLE_FEATURES":
      return `${spec.definition_version} · features ${spec.parameters.features.join(", ")} · window ${spec.parameters.window} · ${spec.parameters.events.length} event rules`;
    case "FORMULA":
      return `${spec.definition_version} · ${spec.parameters.output_name} = ${spec.parameters.expression}`;
  }
}

/** The predicate of an analysis, when its kind has one (EPISODES, EVENT_STUDY). */
export function predicateOf(spec: AiNativeAnalysisSpec): AiNativeEpisodePredicate | null {
  return spec.kind === "EPISODES" || spec.kind === "EVENT_STUDY" ? spec.parameters.predicate : null;
}

const NEGATED: Record<AiNativePredicateOp, AiNativePredicateOp | null> = { ">": "<=", "<": ">=", ">=": "<", "<=": ">", "==": null };

/**
 * `Find counterexamples` (spec 02 §5): the same predicate with its operator
 * negated, on the same binding. `==` has no single negation in the declared
 * operators, so it offers none.
 */
export function negatePredicate(predicate: AiNativeEpisodePredicate): AiNativeEpisodePredicate | null {
  const op = NEGATED[predicate.op];
  return op === null ? null : { ...predicate, op };
}

export interface CardRow {
  k: string;
  v: string;
  absent?: boolean;
  title?: string;
}

/**
 * S12-P30A (walk-through #5): a formula's answer on the card, without Open code. The worker keys its one artifact by the
 * output name: a TABLE with the scalar's `{ name, value }` row or a SERIES. The value is the published text, never rounded.
 */
function formulaResultRow(analysis: AiNativeAnalysis): CardRow | null {
  const spec = analysis.spec;
  if (spec.kind !== "FORMULA") return null;
  const name = spec.parameters.output_name;
  const title = "the formula's output as the worker published it · never rounded here";
  const artifact = currentArtifacts(analysis).find((item) => item.artifact_key === name) ?? null;
  if (artifact === null) {
    const terminal = TERMINAL.has(latestAttempt(analysis)?.status ?? analysis.status);
    return { k: "result", v: terminal ? "none · no output produced" : "not produced yet", absent: true, title };
  }
  if (artifact.state === "NOT_PERSISTED") return { k: "result", v: `${name} · not persisted · ${artifact.not_persisted_reason ?? "reason not published"}`, absent: true, title };
  if (artifact.kind === "SERIES") return { k: "result", v: `${name} · series · ${artifact.rows_count !== null ? `${artifact.rows_count} rows` : "rows not counted"} · Open code shows them`, title };
  const row = artifact.inline_rows?.[0];
  if (row === undefined) return { k: "result", v: `${name} · rows stored · Open code shows them`, title };
  const value = row.value;
  return value === null || value === undefined ? { k: "result", v: `${name} · no value · the formula is undefined here`, absent: true, title } : { k: "result", v: `${name} = ${value}`, title };
}

/** The analysis card rows (spec 02 §6 analysis rows), from the analysis and its binding, verbatim. */
export function analysisRows(input: {
  analysis: AiNativeAnalysis;
  binding: AiNativeMarketBinding | null;
  exposures: readonly AiNativeExposure[] | null;
  sourcePinned: string | null;
}): CardRow[] {
  const { analysis, binding } = input;
  const attempt = latestAttempt(analysis);
  const spec = analysis.spec;
  const rows: CardRow[] = [{ k: "question", v: spec.question }, { k: "definition", v: definitionText(spec), title: "declared definition · kind, version and parameters as sent · not free code" }];

  const scan = [
    spec.inputs.cursor_from ? `from ${spec.inputs.cursor_from}` : null,
    spec.inputs.max_bars !== null ? `≤ ${spec.inputs.max_bars} bars` : null,
  ].filter(Boolean);
  if (spec.inputs.binding_ref === null) {
    rows.push({ k: "selection", v: "no market context · formula inputs only", absent: true });
  } else if (binding !== null && binding.binding_ref === spec.inputs.binding_ref) {
    rows.push({
      k: "selection",
      v: `${rangeText(binding.range)}${scan.length > 0 ? ` · ${scan.join(" · ")}` : " · whole binding"} · snapshot ${binding.snapshot.ref}`,
      title: "UTC range [start inclusive, end exclusive) + snapshot · an index alias is display only",
    });
  } else {
    rows.push({ k: "selection", v: `${spec.inputs.binding_ref}${scan.length > 0 ? ` · ${scan.join(" · ")}` : ""}`, title: "binding of this analysis · not the binding on the chart" });
  }

  const coverage = attempt?.coverage ?? null;
  if (coverage === null && analysis.coverage === null) {
    rows.push({ k: "coverage", v: "not reported yet", absent: true });
  } else {
    const state = coverage?.state ?? analysis.coverage ?? "not reported";
    const scanned = coverage?.bars_scanned != null ? ` · ${coverage.bars_scanned} bars scanned` : "";
    const cursor = coverage?.next_cursor ? ` · next cursor ${coverage.next_cursor}` : " · no cursor";
    rows.push({ k: "coverage", v: `${state}${scanned}${cursor}` });
  }

  const formulaResult = formulaResultRow(analysis); // S12-P30A (walk-through #5)
  if (formulaResult) rows.push(formulaResult);

  const set = analysis.episode_set;
  if (set !== null) {
    const c = set.counts;
    rows.push({
      k: "episodes",
      v: `matched ${c.matched} · candidate ${c.candidate} · eligible ${c.eligible} · labeled ${c.labeled} · censored ${c.censored} · overlap dropped ${c.overlap_dropped}`,
      title: `counts per method · ${set.overlap_policy} · censored at the scanned range end · never 0 for a missing count`,
    });
    if (set.excluded_gaps.length > 0) {
      rows.push({
        k: "excluded gaps",
        v: set.excluded_gaps.map((gap) => `${rangeText(gap)} · ${gap.missing_bars} missing bars`).join(" | "),
        title: "gaps are listed, never filled",
      });
    }
  }

  const e = analysis.estimate;
  rows.push({
    k: "estimate",
    v: `cpu_ms ${e.cpu_ms} · wall_ms ${e.wall_ms} · memory_bytes ${e.memory_bytes} · output_bytes ${e.output_bytes}${e.bars !== null ? ` · bars ${e.bars}` : ""} · before run`,
    title: "estimate · from the resource governor · not a receipt",
  });
  rows.push(
    analysis.usage
      ? {
          k: "usage",
          v: `cpu_ms ${analysis.usage.cpu_ms} · elapsed_ms ${analysis.usage.elapsed_ms} · rss_peak_bytes ${analysis.usage.rss_peak_bytes} · receipt ${analysis.analysis_id}`,
          title: "usage receipt · measured by the runner",
        }
      : { k: "usage", v: "not measured yet", absent: true, title: "usage arrives with a terminal attempt" },
  );
  rows.push({
    k: "code",
    v: `${analysis.code.digest} · image ${analysis.code.image} · definitions ${analysis.code.definition_version} · cutoff ${spec.cutoff_utc_ms !== null ? utcText(spec.cutoff_utc_ms) : "NOT_RESOLVED"}`,
    title: "code digest · dependency image · information cutoff",
  });

  const artifacts = currentArtifacts(analysis);
  rows.push(
    artifacts.length > 0
      ? {
          k: "artifacts",
          v: artifacts
            .map((artifact) => `${artifact.kind} ${artifact.title} · ${artifact.state}${artifact.rows_count !== null ? ` · ${artifact.rows_count} rows` : ""}${artifact.truncated ? " · truncated" : ""}${artifact.not_persisted_reason ? ` · ${artifact.not_persisted_reason}` : ""}`)
            .join(" | "),
        }
      : { k: "artifacts", v: TERMINAL.has(attempt?.status ?? analysis.status) ? "none · no output produced · NOT_PERSISTED" : "none yet", absent: true },
  );

  if (input.exposures !== null) {
    const delivered = input.exposures.filter(
      (row) => row.ref.analysis_id === analysis.analysis_id || (spec.inputs.binding_ref !== null && row.ref.binding_ref === spec.inputs.binding_ref),
    );
    rows.push(
      delivered.length > 0
        ? { k: "exposure", v: `${exposureSummary(delivered, true)} · per evaluation unit`, title: "exposure ledger · what this session delivered to the model" }
        : { k: "exposure", v: "not delivered to the model in this session", absent: true, title: "exposure ledger · what this session delivered to the model" },
    );
  }

  rows.push(
    input.sourcePinned
      ? { k: "source", v: `${input.sourcePinned} · not required`, title: "pinned by you · not required for an E1 analysis" }
      : { k: "source", v: SOURCE_NOT_NEEDED, absent: true, title: "no source pinned · the analysis binds data only" },
  );
  rows.push({ k: "level", v: LEVEL_E1 }, { k: "authority", v: AUTHORITY_E1 });
  if (attempt !== null) {
    rows.push({
      k: "attempt",
      v: `${attempt.ordinal} of ${analysis.attempts.length} · ${attempt.runner} · ${attempt.status}${attempt.terminal_reason ? ` · ${attempt.terminal_reason}` : ""}`,
      title: "the newest attempt · earlier attempts and their artifacts are kept",
    });
  }
  return rows;
}

/** The rows cursor `Next page` reads (a persisted cursor only, spec 02 §5), or null. */
export function rowsCursorOf(analysis: AiNativeAnalysis): string | null {
  const artifact = currentArtifacts(analysis).find((item) => item.state === "READY" && item.next_cursor !== null);
  return artifact?.next_cursor ?? analysis.cursor ?? null;
}

/** One cell of an artifact table, verbatim; null is a typed absence, never `0` or `-`. */
export function cellText(value: string | number | boolean | null | undefined): { text: string; absent: boolean } {
  if (value === null || value === undefined) return { text: "not published", absent: true };
  return { text: String(value), absent: false };
}

/**
 * A forward-return cell (spec 02 §6 event study): the decimal string as
 * published, or — when the label is not available — `synthetic · not shown`
 * on fixture bars and `label not available` elsewhere. Never 0.
 */
export function forwardText(row: AiNativeArtifactRow, column: string, source: EvidenceSourceKind): { text: string; absent: boolean } {
  const value = row[column];
  if (value !== null && value !== undefined) return { text: String(value), absent: false };
  if (row.label_available === false) return { text: source === "FIXTURE" ? SYNTHETIC_NOT_SHOWN : "label not available", absent: true };
  return { text: "not published", absent: true };
}

/* ------------------------------------------- limit enforcement (S3-B1-F1) */

export const ENFORCEMENT_NOT_TERMINAL = "not reported · attempt not terminal";
export const ENFORCEMENT_IN_PROCESS = "not reported · in-process attempt · no worker limits";
export const ENFORCEMENT_NOT_REPORTED = "not reported for this attempt";
export const ENFORCEMENT_TITLE = "how each limit was enforced on the runner host, as the worker reported it · verbatim";

const ENFORCEMENT_TONE: Record<AiNativeAnalysisEnforcementState, ChipTone> = {
  ENFORCED: "green",
  BEST_EFFORT: "gold",
  NOT_ENFORCED: "red",
  NOT_APPLICABLE: "grey",
};

/**
 * The attempt's `enforcement` record as rows (key and state verbatim, server
 * order), or the typed absence saying why there is none: the attempt is not
 * terminal yet, it ran in process, or the server did not report it (a
 * control-ended attempt or an older row). Never an empty list, never 0.
 */
export function enforcementOf(
  attempt: AiNativeAnalysisAttempt,
): { kind: "rows"; rows: { key: string; state: AiNativeAnalysisEnforcementState; tone: ChipTone }[] } | { kind: "absent"; reason: string } {
  const record = attempt.enforcement;
  if (record && Object.keys(record).length > 0) {
    return { kind: "rows", rows: Object.entries(record).map(([key, state]) => ({ key, state, tone: ENFORCEMENT_TONE[state] ?? "plain" })) };
  }
  if (!TERMINAL.has(attempt.status)) return { kind: "absent", reason: ENFORCEMENT_NOT_TERMINAL };
  if (attempt.runner === "IN_PROCESS_TS") return { kind: "absent", reason: ENFORCEMENT_IN_PROCESS };
  return { kind: "absent", reason: ENFORCEMENT_NOT_REPORTED };
}

/* ---------------------------------------------- rendered code (S3-B1-F1) */

export const CODE_RENDERED_ABSENT = "rendered code not carried by this document";

/* ------------------------------------------------ PLOT_SPEC (S3-B1-F1) */

export const PLOT_FIXTURE_CAPTION = "plot · fixture bars · synthetic";
export const PLOT_SHOW_TABLE = "Show as table";
export const PLOT_SHOW_PLOT = "Show as plot";
export const PLOT_GAP_TEXT = "no value · gap";

export interface PlotPoint {
  /** The x and y cells as the server sent them (printed). */
  xText: string;
  yText: string;
  /** Geometry only — never printed. Null y is a gap. */
  x: number;
  y: number | null;
}

export type PlotState =
  | { kind: "spec-not-persisted"; reason: string }
  | { kind: "spec-unreadable"; reason: string }
  | { kind: "data-not-persisted"; spec: AiNativePlotSpecRow; reason: string }
  | { kind: "data-not-inline"; spec: AiNativePlotSpecRow; data: AiNativeArtifactManifest }
  | { kind: "field-absent"; spec: AiNativePlotSpecRow; data: AiNativeArtifactManifest; missing: string[] }
  | { kind: "drawable"; spec: AiNativePlotSpecRow; data: AiNativeArtifactManifest; points: PlotPoint[]; ordinal: boolean; ruleX: number | null; gaps: number; alt: string };

function plotSpecRow(row: AiNativeArtifactRow | undefined): AiNativePlotSpecRow | null {
  if (!row) return null;
  const text = (key: string) => typeof row[key] === "string" && (row[key] as string).length > 0;
  if (row.spec_version !== "ai_native.plot.v1" || row.mark !== "line" || row.null_policy !== "gap") return null;
  if (!["data_ref", "x_field", "x_title", "y_field", "y_title", "title"].every(text)) return null;
  const rule = row.rule_x;
  if (rule !== undefined && rule !== null && typeof rule !== "number") return null;
  return row as unknown as AiNativePlotSpecRow;
}

function geometry(value: string | number | boolean | null | undefined): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * A PLOT_SPEC artifact resolved against its sibling data artifact (same
 * attempt, `artifact_key === data_ref`). Each refusal is its own state: the
 * spec not persisted (with the server's reason, e.g. PLOT_SPEC_INVALID), the
 * spec row not in the v1 shape, the data artifact missing or NOT_PERSISTED,
 * its rows not inline, a named field absent from its columns. When drawable,
 * every point keeps the server's texts; a null (or non-numeric) y is a gap,
 * never 0 and never interpolated. The numbers here are geometry only.
 */
export function plotOf(spec: AiNativeArtifactManifest, artifacts: readonly AiNativeArtifactManifest[]): PlotState {
  if (spec.state === "NOT_PERSISTED") return { kind: "spec-not-persisted", reason: spec.not_persisted_reason ?? "reason not published" };
  const rows = spec.inline_rows ?? [];
  const row = rows.length === 1 ? plotSpecRow(rows[0]) : null;
  if (!row) return { kind: "spec-unreadable", reason: rows.length === 0 ? "no spec row published" : rows.length > 1 ? `${rows.length} spec rows · one expected` : "spec row not ai_native.plot.v1" };
  const data = artifacts.find((item) => item.attempt_id === spec.attempt_id && item.artifact_key === row.data_ref && item.kind !== "PLOT_SPEC");
  if (!data) return { kind: "data-not-persisted", spec: row, reason: `no artifact ${row.data_ref} in this attempt` };
  if (data.state === "NOT_PERSISTED") return { kind: "data-not-persisted", spec: row, reason: data.not_persisted_reason ?? "reason not published" };
  const dataRows = data.inline_rows;
  if (dataRows === null) return { kind: "data-not-inline", spec: row, data };
  const columns = data.columns ?? Object.keys(dataRows[0] ?? {});
  const missing = [row.x_field, row.y_field].filter((field) => !columns.includes(field));
  if (missing.length > 0) return { kind: "field-absent", spec: row, data, missing };
  const xs = dataRows.map((item) => geometry(item[row.x_field]));
  const ordinal = xs.some((x) => x === null);
  const points: PlotPoint[] = dataRows.map((item, index) => ({
    xText: cellText(item[row.x_field]).text,
    yText: item[row.y_field] === null || item[row.y_field] === undefined ? PLOT_GAP_TEXT : String(item[row.y_field]),
    x: ordinal ? index : (xs[index] as number),
    y: geometry(item[row.y_field]),
  }));
  const rule = row.rule_x ?? null;
  const ordinalRule = rule === null ? -1 : points.findIndex((point) => point.xText === String(rule));
  const ruleX = rule === null ? null : !ordinal ? rule : ordinalRule >= 0 ? ordinalRule : null;
  const gaps = points.filter((point) => point.y === null).length;
  const alt = [
    row.title,
    `${row.y_title} over ${row.x_title}`,
    `${points.length} points`,
    gaps > 0 ? `${gaps} gaps` : "no gaps",
    rule === null ? "no reference rule" : `rule at ${row.x_field} ${rule}`,
    `data ${row.data_ref}`,
  ].join(" · ");
  return { kind: "drawable", spec: row, data, points, ordinal, ruleX, gaps, alt };
}

/** The line's runs: consecutive points with a y, split at every gap (never bridged). */
export function plotRuns(points: readonly PlotPoint[]): PlotPoint[][] {
  const runs: PlotPoint[][] = [];
  let run: PlotPoint[] = [];
  for (const point of points) {
    if (point.y === null) {
      if (run.length > 0) runs.push(run);
      run = [];
    } else run.push(point);
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/* ------------------------------------------------ live region (PV7 F-04) */

/**
 * The words the screen's one polite live region says for an analysis card:
 * its id and the newest attempt's status as the server sent it, with the
 * queue position while QUEUED and the terminal reason once terminal.
 */
export function analysisLiveText(analysis: AiNativeAnalysis): string {
  const attempt = latestAttempt(analysis);
  const status = attempt?.status ?? analysis.status;
  if (status === "QUEUED") {
    return `analysis ${analysis.analysis_id} · QUEUED · ${attempt?.queue_position !== null && attempt?.queue_position !== undefined ? `position ${attempt.queue_position}` : "position not published"}`;
  }
  if (status === "RUNNING") return `analysis ${analysis.analysis_id} · RUNNING`;
  return `analysis ${analysis.analysis_id} · ${status}${attempt?.terminal_reason ? ` · ${attempt.terminal_reason}` : ""}`;
}

/**
 * What changed since the last look (each change said once): a card seen
 * before whose words changed, or a card first seen while still QUEUED or
 * RUNNING (a terminal card first seen on load is history, not news). `seen`
 * is updated in place.
 */
export function analysisLiveChanges(seen: Map<string, string>, analyses: readonly AiNativeAnalysis[]): string[] {
  const lines: string[] = [];
  for (const analysis of analyses) {
    const text = analysisLiveText(analysis);
    const before = seen.get(analysis.analysis_id);
    if (before === undefined ? isActive(analysis) : before !== text) lines.push(text);
    seen.set(analysis.analysis_id, text);
  }
  return lines;
}

/* -------------------------------------------------------- Activity rows */

const ACTIVITY_LABEL: Record<AiNativeAnalysisStatus, { label: string; tone: ChipTone }> = {
  QUEUED: { label: "queued", tone: "grey" },
  RUNNING: { label: "computing statistics", tone: "teal" },
  SUCCEEDED: { label: "review ready", tone: "green" },
  PARTIAL: { label: "review ready", tone: "gold" },
  TIMED_OUT: { label: "computing statistics", tone: "red" },
  FAILED: { label: "analysis failed", tone: "red" },
  CANCELLED: { label: "analysis cancelled", tone: "plain" },
};

/**
 * Activity rows of the analyses this view read (spec 02 §8.4 Activity:
 * `computing statistics`, `review ready`, `… · timed out`), one per attempt
 * transition the server published, at its own time. Never a transition the
 * server did not list.
 */
export function analysisActivityRows(analyses: readonly AiNativeAnalysis[]): ActivityRow[] {
  const rows: ActivityRow[] = [];
  for (const analysis of analyses) {
    for (const attempt of analysis.attempts) {
      for (const transition of attempt.transitions) {
        const words = ACTIVITY_LABEL[transition.status];
        const usage = TERMINAL.has(transition.status) && attempt.usage ? ` · cpu_ms ${attempt.usage.cpu_ms} · rss_peak_bytes ${attempt.usage.rss_peak_bytes}` : "";
        const tail =
          transition.status === "TIMED_OUT"
            ? ` · ${transition.reason_code ?? "limit"} · timed out`
            : transition.status === "PARTIAL"
              ? " · truncated"
              : transition.status === "QUEUED" && attempt.queue_position !== null
                ? ` · position ${attempt.queue_position}`
                : "";
        rows.push({
          sequence: transition.at_utc_ms,
          type: "analysis.transition",
          atUtcMs: transition.at_utc_ms,
          label: words.label,
          tone: words.tone,
          detail: `${analysis.analysis_id} · attempt ${attempt.ordinal}${tail}${usage}`,
          title: `analysis ${analysis.analysis_id} · ${transition.status}${transition.reason_code ? ` · ${transition.reason_code}` : ""}`,
        });
      }
    }
  }
  return rows;
}

/** Event rows and analysis rows in time order (an event row without a time keeps its place). */
export function mergeActivity(events: readonly ActivityRow[], analyses: readonly ActivityRow[]): ActivityRow[] {
  const all = [...events.map((row, index) => ({ row, index })), ...analyses.map((row, index) => ({ row, index: events.length + index }))];
  return all
    .sort((left, right) => (left.row.atUtcMs ?? 0) - (right.row.atUtcMs ?? 0) || left.index - right.index)
    .map(({ row }) => row);
}

/* -------------------------------------------------------------- compute */

/** The Context `compute` row from the snapshot's compute axis, verbatim; absent when the snapshot carries none. */
export function computeText(axis: AiNativeComputeAxis | undefined): { text: string; absent: boolean } {
  if (!axis) return { text: "not reported · analysis flag off or no snapshot", absent: true };
  /* S11-A1 (B3 F7-09): `queued_previews` names how many of `queued` are previews (preview flag on); absent → the S10 words, never a 0. */
  const previews = typeof axis.queued_previews === "number" ? ` (${axis.queued_previews} of them previews)` : "";
  return {
    text: `${axis.profile} · ${axis.active} active · ${axis.queued} queued${previews} · ${axis.budget.analyses_remaining} analyses left · cpu_ms ${axis.budget.cpu_ms_remaining} left`,
    absent: false,
  };
}

/* ------------------------------------------------------- Analyze this form */

/** S12-P30A (walk-through #4): `AnalysisNameSchema` (`^[a-z][a-z0-9_]{0,31}$`) in words. */
export const OUTPUT_NAME_RULE = "the output name starts with a lowercase letter, then lowercase letters, digits or _ · 32 characters at most";
export const OUTPUT_NAME_RESERVED = "the output name code is reserved · pick another";

export const KIND_OPTIONS: readonly AiNativeAnalysisKind[] = ["EPISODES", "EVENT_STUDY", "CANDLE_FEATURES", "FORMULA"];
export const FEATURE_OPTIONS: readonly AiNativeCandleFeature[] = [
  "range_ratio",
  "body_ratio",
  "upper_wick_ratio",
  "lower_wick_ratio",
  "return",
  "gap_pct",
  "true_range",
  "rolling_volatility",
  "volume_ratio",
  "body",
  "range",
  "gap",
  "rolling_volume_mean",
];
export const OP_OPTIONS: readonly AiNativePredicateOp[] = [">=", ">", "<=", "<", "=="];

// S12-P7 (DX-335, walk-through #3)
/**
 * formula.v1's callable names, as the published contract states them
 * (`packages/contracts/ai-native/analysis/job.schema.json`, FORMULA
 * parameters; control-api `AI_NATIVE_FORMULA_FUNCTIONS`). A copy, pinned to
 * the contract by a test: a new function is a contract change.
 */
export const FORMULA_FUNCTIONS = ["abs", "min", "max", "mean", "std", "sum", "log", "exp", "sqrt", "pct_change", "rolling_mean", "rolling_std", "shift"] as const;
/** The bar columns a formula may name once the analysis names a binding (the bars page columns). */
export const FORMULA_BAR_COLUMNS = ["open", "high", "low", "close", "volume"] as const;

/**
 * The formula field's placeholder and help for the inputs this form declares.
 * The form sends no series or scalars (`buildSpec`: `series: {}`, `scalars:
 * {}`), so without a readable binding only numbers and functions are valid;
 * a FIXTURE or VENUE binding adds its bar columns. The placeholder is always
 * an expression the server's static check accepts for those inputs.
 */
export function formulaHelp(binding: AiNativeMarketBinding | null): { placeholder: string; inputs: string; functions: string } {
  const bars = binding !== null && barsReadable(binding);
  return {
    placeholder: bars ? "(high - low) / open" : "sqrt(2) * abs(-1.5)",
    inputs: bars ? `declared inputs · bar columns of ${binding.binding_ref} · ${FORMULA_BAR_COLUMNS.join(" ")}` : "declared inputs · none · numbers and functions only",
    functions: `functions · ${FORMULA_FUNCTIONS.join(" ")}`,
  };
}
// end S12-P7

/** The default per-job budget: the `analysis_v1` profile (S3_COMMON §19.2 defaults: 30 s CPU, 60 s wall, 512 MiB, 16 MiB out). */
export const DEFAULT_BUDGET = { cpu_ms: 30000, wall_ms: 60000, memory_bytes: 536870912, output_bytes: 16777216 } as const;

/** S12-P30B (QF-BE-12): what a form's budget row chose for this analysis; a field left out keeps the profile's value. */
export interface AnalysisBudgetChoice {
  cpu_ms?: number;
  wall_ms?: number;
  max_bars?: number;
}

/** S12-P31 (F71): the budget on 02's scope line; `max_bars` is the scope's own clause, not a change to the profile. */
export function analysisBudgetWord(choice: AnalysisBudgetChoice): string {
  const changed = (choice.cpu_ms ?? DEFAULT_BUDGET.cpu_ms) !== DEFAULT_BUDGET.cpu_ms || (choice.wall_ms ?? DEFAULT_BUDGET.wall_ms) !== DEFAULT_BUDGET.wall_ms;
  return changed ? "analysis_v1 · changed in the row below" : "analysis_v1";
}

/** S12-P30B: a readable market input and no range asked, so `max_bars` has a whole binding to bound (an asked range wins over it). */
export function scansWholeBinding(binding: AiNativeMarketBinding | null, range: AiNativeUtcRange | null): boolean {
  return binding !== null && barsReadable(binding) && range === null;
}

export interface AnalyzeForm {
  question: string;
  kind: AiNativeAnalysisKind;
  feature: AiNativeCandleFeature;
  op: AiNativePredicateOp;
  value: string;
  window: string;
  horizon: string;
  preBars: string;
  expression: string;
  outputName: string;
  labels: boolean;
}

export const EMPTY_FORM: AnalyzeForm = {
  question: "",
  kind: "EPISODES",
  feature: "range_ratio",
  op: ">=",
  value: "",
  window: "",
  horizon: "",
  preBars: "0",
  expression: "",
  outputName: "result",
  labels: false,
};

const DECIMAL = /^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/;
const INTEGER = /^[0-9]{1,3}$/;

function whole(text: string, min: number, max: number): number | null {
  if (!INTEGER.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= min && value <= max ? value : null;
}

/**
 * The `POST analyses` spec for the form, or why it is blocked (in words, shown
 * inline; nothing is sent). A candle kind needs the pinned binding; the asked
 * range narrows the scan to `cursor_from` + `max_bars` (interval arithmetic,
 * the server re-checks it is inside the binding). Decimal inputs stay strings.
 */
export function buildSpec(form: AnalyzeForm, binding: AiNativeMarketBinding | null, range: AiNativeUtcRange | null, chosen: AnalysisBudgetChoice = {}):
  | { kind: "ok"; spec: AiNativeAnalysisSpec }
  | { kind: "blocked"; reason: string } {
  const question = form.question.trim();
  if (question.length === 0) return { kind: "blocked", reason: "write the question first" };
  if (form.kind !== "FORMULA" && binding === null) return { kind: "blocked", reason: "no market context · resolve data first" };
  if (form.kind !== "FORMULA" && binding && !barsReadable(binding)) return { kind: "blocked", reason: "dataset bindings are metadata only here · choose a VENUE or FIXTURE context" };
  /* A formula declares no inputs on a dataset context (formulaHelp), so it does not name a context whose bars cannot be read. */
  const input = binding && !barsReadable(binding) ? null : binding;
  const scan =
    input !== null && range !== null
      ? { cursor_from: `t:${range.start_inclusive_utc_ms}`, max_bars: Math.max(1, Math.floor((range.end_exclusive_utc_ms - range.start_inclusive_utc_ms) / input.interval_ms)) }
      : { cursor_from: null, max_bars: input !== null ? chosen.max_bars ?? null : null };
  const { max_bars: _scan, ...job } = chosen;
  const common = {
    question,
    inputs: { binding_ref: input?.binding_ref ?? null, ...scan, series: {}, scalars: {} },
    budget: { ...DEFAULT_BUDGET, ...job },
    seed: null,
    cutoff_utc_ms: input?.cutoff_utc_ms ?? null,
    labels_allowed: form.labels,
  };
  const predicate = (): AiNativeEpisodePredicate | string => {
    if (!DECIMAL.test(form.value.trim())) return "the threshold is not a decimal number";
    const window = form.window.trim();
    if (window.length > 0 && whole(window, 2, 512) === null) return "the window is a whole number from 2 to 512";
    return { feature: form.feature, op: form.op, value: form.value.trim(), ...(window.length > 0 ? { params: { window: Number(window) } } : {}) };
  };
  switch (form.kind) {
    case "EPISODES": {
      const p = predicate();
      if (typeof p === "string") return { kind: "blocked", reason: p };
      const horizon = form.horizon.trim();
      if (horizon.length > 0 && whole(horizon, 1, 512) === null) return { kind: "blocked", reason: "the horizon is a whole number of bars from 1 to 512" };
      return {
        kind: "ok",
        spec: { ...common, kind: "EPISODES", definition_version: "episodes.v1", parameters: { predicate: p, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: horizon.length > 0 ? Number(horizon) : null } },
      };
    }
    case "EVENT_STUDY": {
      const p = predicate();
      if (typeof p === "string") return { kind: "blocked", reason: p };
      const horizon = whole(form.horizon, 1, 512);
      if (horizon === null) return { kind: "blocked", reason: "the horizon is a whole number of bars from 1 to 512" };
      const pre = whole(form.preBars, 0, 512);
      if (pre === null) return { kind: "blocked", reason: "pre bars is a whole number from 0 to 512" };
      return {
        kind: "ok",
        spec: {
          ...common,
          kind: "EVENT_STUDY",
          definition_version: "event_study.v1",
          parameters: { predicate: p, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: horizon, pre_bars: pre, price_definition: "CLOSE_TO_CLOSE" },
        },
      };
    }
    case "CANDLE_FEATURES": {
      const window = whole(form.window.trim().length > 0 ? form.window : "20", 2, 512);
      if (window === null) return { kind: "blocked", reason: "the window is a whole number from 2 to 512" };
      return { kind: "ok", spec: { ...common, kind: "CANDLE_FEATURES", definition_version: "candle_features.v1", parameters: { features: [form.feature], window, events: [] } } };
    }
    case "FORMULA": {
      const expression = form.expression.trim();
      if (expression.length === 0) return { kind: "blocked", reason: "write the formula first" };
      /* S12-P30A (walk-through #4): the whole rule, so a name that fails on length reads its real cause; `code` is the worker's own artifact key. */
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(form.outputName.trim())) return { kind: "blocked", reason: OUTPUT_NAME_RULE };
      if (form.outputName.trim() === "code") return { kind: "blocked", reason: OUTPUT_NAME_RESERVED };
      return { kind: "ok", spec: { ...common, kind: "FORMULA", definition_version: "formula.v1", parameters: { expression, output_name: form.outputName.trim() } } };
    }
  }
}

/* ------------------------------------------------------------ Save lesson */

export const ANALYSIS_GET_OPERATION = "aiNativeAnalysisGetV1";

/**
 * `Save lesson` on an analysis card (spec 02 §5): an observation on the
 * pinned alpha's profile citing the analysis (and its binding) as the ref.
 * No value: artifact numbers are not C06 metrics, so nothing numeric is
 * recorded. Blocked without an alpha (a lesson belongs to an alpha profile).
 */
export function buildAnalysisLesson(input: {
  alphaId: string | null;
  sessionId: string | null;
  analysis: AiNativeAnalysis;
  assertion: string;
  method: string;
  receiptReadAt: number | null;
}): { kind: "ok"; body: AiNativeObservationCreateRequest } | { kind: "blocked"; reason: string } {
  if (input.alphaId === null) return { kind: "blocked", reason: LESSON_NO_ALPHA };
  const assertion = input.assertion.trim();
  if (assertion.length === 0) return { kind: "blocked", reason: LESSON_NO_ASSERTION };
  const method = input.method.trim();
  return {
    kind: "ok",
    body: {
      alpha_id: input.alphaId,
      run_id: null,
      session_id: input.sessionId,
      assertion,
      value: null,
      method: method.length > 0 ? method : null,
      scope: { lane: null, window: null, fold: null },
      refs: [
        {
          operation_id: ANALYSIS_GET_OPERATION,
          ref: {
            alpha_id: input.alphaId,
            analysis_id: input.analysis.analysis_id,
            ...(input.analysis.spec.inputs.binding_ref ? { binding_ref: input.analysis.spec.inputs.binding_ref } : {}),
          },
          receipt_read_at_utc_ms: input.receiptReadAt,
        },
      ],
    },
  };
}
