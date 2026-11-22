/**
 * AI Native Loop — 05 readout and review selectors (pure; S7_COMMON DX-200…
 * DX-209; spec 05 §3 complete readout, §4 Review axis, §5 actions, §8.4).
 *
 * Screen 05's S7 card reads one server document, `GET sessions/{sid}/readout`
 * (derived from persisted rows, never stored), plus the latest review attempt
 * (`GET reviews/{rvw}`) and the alpha profile for the assessment the review
 * produced. These functions turn those facts into the rows and lines of the
 * card: every row is a value the server sent or the typed absence it sent
 * (`NOT_RECORDED`, `NO_EXPERIMENT`, `SINGLE_NODE_NO_COMPARATOR`), never `0`,
 * `-` or `N/A`; every run id goes through `runLabel`; counts are the S6
 * counts verbatim; a review's prose is always `agent text · not
 * machine-checked`.
 *
 * Words marked `[SUY RA]` are inferred (no hi-fi string exists for that
 * state); the others are spec 05 §8.4 verbatim.
 *
 * S12-P24 (QF-05-12, F40): four rows come from the pinned run's own reads, not
 * from the readout document: params (requested spec), modelled events and
 * fold (the Hub) and sampling (the series). Fold says what the Hub publishes,
 * in words that make no out-of-sample claim. S12-P29: on the current-source
 * lane modelled events come from the retained transition ledger instead.
 *
 * What this module never does: count, sum or compare numbers, parse a
 * decimal, call a review "verified", say "supports" before a READY review,
 * or claim a fold / OOS result from fixed windows.
 */

import type {
  ActionAffordance,
  AiNativeAlphaProfile,
  AiNativeAssessment,
  AiNativeAssessmentCreateRequest, // S12-P10
  AiNativeAssessmentEvidenceStatus, // S12-P10
  AiNativeDecisionCreateRequest,
  AiNativeDecisionKind,
  AiNativeDiagnosisRow,
  AiNativeExposureUnit,
  AiNativeMemoryErrorDetails,
  AiNativeObservationRole,
  AiNativeProfileRef,
  AiNativeReadout,
  AiNativeReadoutCounts,
  AiNativeReadoutLimit,
  AiNativeReadoutNode,
  AiNativeReviewAttemptReceipt,
  AiNativeReviewState,
  ReadLane, // S12-P24
} from "../api/types";
import type { EvidenceHub } from "../../../research/evidenceClient"; // S12-P24
import { c06Text } from "./researchEvidence";
import { reviewAxisText } from "./axes"; // S10 lead (F13-03)
import type { ReadSlot, RunWindow, SeriesSampleRead, TransitionsRead } from "./useRunEvidence"; // S12-P24; S12-P29: TransitionsRead
import { runLabel } from "./verify";

/* ------------------------------------------------------------ the flags */

/**
 * The S7 rows exist in the snapshot only while `FEATURE_AI_NATIVE_READOUT`
 * is on (B1 memory axis); off, the snapshot keeps the S6 shape byte for byte
 * and 05 stays the S2 screen (DX-86 copy included).
 */
export function memoryFlags(actions: readonly ActionAffordance[] | null | undefined): { readout: boolean; reviews: boolean } {
  const review = actions?.find((row) => row.action_id === "reviews.request") ?? null;
  return { readout: review !== null, reviews: review !== null && review.reason_code !== "AI_NATIVE_REASON_FLAG_OFF" };
}

/* ---------------------------------------------------------- copy (§8.4) */

export const EXPERIMENT_READOUT = "Experiment readout";
export const PROBE_READOUT = "Probe readout · historical lane";
/** `[SUY RA]` the current-source counterpart of the probe title. */
export const PROBE_READOUT_CURRENT = "Probe readout · current-source lane";
export const NOT_A_REVIEW = "outcome summary · not a review";
export const PROPOSED_CHIP = "proposed";
export const PENDING_RUN_EVIDENCE = "PENDING_RUN_EVIDENCE";
export const AGENT_TEXT = "agent text · not machine-checked";
// S7-A-F1 (a): the review output's `prose` constant (`AiNativeReviewOutput.prose: "UNVERIFIED"`), shown verbatim beside each prose label.
export const PROSE_UNVERIFIED = "UNVERIFIED";
// end S7-A-F1
export const NOT_A_VERDICT = "Nothing on this screen is a verdict.";
export const RELOAD_RESTORED = "Reload restored this from receipts and events, not from the chat history.";
export const PROVIDER_UNAVAILABLE = "provider unavailable";
export const REVIEW_PENDING = "review pending";
/** `[SUY RA]` the stale review line (spec 05 §3 B5 is ABSENT in the hi-fi). */
export const REVIEW_STALE_LINE = "review stale · evidence revision changed · retry review reads the new revision";
/** `[SUY RA]` D-3: the first attempt needs a label; the hi-fi draws only `Retry review`. */
export const REQUEST_REVIEW = "Request review";
export const RETRY_REVIEW = "Retry review";
/** `[SUY RA]` the review action's title (replaces DX-86). */
export const REVIEW_REQUEST_TITLE = "reviews.request · new review attempt · zero QuantBT runs";
export const REVIEW_DECISION = "Review decision";
/** `[SUY RA]` the Review decision title. */
export const REVIEW_DECISION_TITLE = "navigation.resolve · ai_native_next · decisions are accepted on 06 Next, never here";
/** `S06:220` the effects of a decision whose derived effects are the C07 constants. */
export const NO_EFFECTS = "rejects nothing · source unchanged · no new run";

/** The review chip of the card (§8.4 where drawn, `[SUY RA]` otherwise). */
export const REVIEW_CHIP: Record<AiNativeReviewState, { label: string; tone: "grey" | "gold" | "green" | "red" | "teal" }> = {
  NOT_REQUESTED: { label: "review not requested", tone: "grey" },
  WAITING_EVIDENCE: { label: REVIEW_PENDING, tone: "grey" },
  GENERATING: { label: "review generating", tone: "teal" },
  READY: { label: "review ready", tone: "green" },
  FAILED_PROVIDER: { label: PROVIDER_UNAVAILABLE, tone: "red" },
  STALE: { label: "review stale", tone: "gold" },
};

export const TERMINAL_REVIEW: readonly AiNativeReviewState[] = ["READY", "FAILED_PROVIDER", "STALE"];

export function isTerminalReview(state: AiNativeReviewState | string | null | undefined): boolean {
  return state !== null && state !== undefined && (TERMINAL_REVIEW as readonly string[]).includes(state);
}

/* --------------------------------------------------------- one card row */

export interface ReadoutRow {
  key: string;
  label: string;
  value: string;
  absent: boolean;
  /** Starts with the value (S5 title rule); the basis or the source of the value follows. */
  title: string;
  /** True for model prose: rendered with `agent text · not machine-checked`. */
  prose?: boolean;
  /** S12-P24 (QF-05-13): the records this row cites that name a run; each opens that run's source context. */
  sources?: readonly { record_id: string; run_id: string; evidence_ref: string | null }[];
}

function row(key: string, value: string, absent: boolean, why: string, prose = false): ReadoutRow {
  return { key, label: key, value, absent, title: `${value} · ${why}`, ...(prose ? { prose: true } : {}) };
}

/** A batch carries the S6 counts; a probe answers `counts: null` (DX-S7-B1-16). */
export function isBatch(readout: AiNativeReadout): boolean {
  return !("absence" in readout.ran) && readout.ran.counts !== null;
}

/**
 * The card head as the hi-fi draws it: a batch is `Experiment readout` ·
 * `<experiment> · outcome summary · not a review` (`agent` view); a probe is
 * `Evidence finding` · `Probe readout · historical lane` (`available` view).
 */
export function readoutHead(readout: AiNativeReadout): { kind: string; title: string } {
  if (isBatch(readout)) return { kind: EXPERIMENT_READOUT, title: `${readout.scope.experiment_id ?? "no experiment"} · ${NOT_A_REVIEW}` };
  return { kind: "Evidence finding", title: readout.scope.lane === "CURRENT_SOURCE" ? PROBE_READOUT_CURRENT : PROBE_READOUT };
}

/** `planned 6 · reused 2 · admitted 3 · not started 0 · skipped 1` (S6 format), unresolved / failed only when not zero. */
export function countsText(counts: AiNativeReadoutCounts): string {
  const parts = [
    `planned ${counts.planned_nodes}`,
    `reused ${counts.reused_nodes}`,
    `admitted ${counts.admitted_new_runs}`,
    `not started ${counts.not_started_nodes}`,
    `skipped ${counts.skipped_nodes}`,
  ];
  if (counts.unresolved_nodes !== 0) parts.push(`unresolved ${counts.unresolved_nodes}`);
  if (counts.failed_nodes !== 0) parts.push(`failed ${counts.failed_nodes}`);
  return parts.join(" · ");
}

/** One node as a line: `a · w2 · REUSED · rrun_… · REUSE` (a node without a run says so). */
export function nodeLine(node: AiNativeReadoutNode, runtime: string | null): string {
  const label = node.label ?? node.node_key;
  const run = node.run_id ? runLabel(node.run_id, runtime) : "no run · no evidence";
  return `${label} · ${node.state} · ${run}${node.link_kind ? ` · ${node.link_kind}` : ""}`;
}

/** The nodes that never produced a run (skipped, failed before admission): the hi-fi `failed` row. */
export function failedNodes(readout: AiNativeReadout): AiNativeReadoutNode[] {
  if ("absence" in readout.ran) return [];
  return readout.ran.nodes.filter((node) => node.run_id === null && (node.state === "SKIPPED" || node.state.startsWith("FAILED")));
}

/** `[SUY RA]` the words of one limit code. */
export const LIMIT_WORDS: Record<AiNativeReadoutLimit, string> = {
  FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM: "fixed windows · no fold or OOS claim",
  ONE_TRIAL_PER_NODE: "1 trial per node",
  REUSED_RUN_NOT_INDEPENDENT: "reused runs are not independent",
  CONFOUNDED_PAIR: "a pair is confounded",
  REUSE_SNAPSHOT_NOT_RE_RESOLVED: "reuse snapshot not re-resolved",
  EVIDENCE_PENDING: "evidence pending",
  REVIEW_PROSE_NOT_MACHINE_CHECKED: "review prose not machine-checked",
};

/** The limits line: the fixed probe reads `1 trial · 1 window · no OOS claim` (§8.4 `available`), every other code its own words. */
export function limitsText(readout: AiNativeReadout): string {
  const limits = [...readout.limits];
  const parts: string[] = [];
  if (!isBatch(readout) && limits.includes("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM") && limits.includes("ONE_TRIAL_PER_NODE")) {
    parts.push("1 trial · 1 window · no OOS claim");
    limits.splice(limits.indexOf("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM"), 1);
    limits.splice(limits.indexOf("ONE_TRIAL_PER_NODE"), 1);
  }
  for (const code of limits) parts.push(LIMIT_WORDS[code] ?? code);
  return parts.join(" · ");
}

/**
 * The diagnosis line (DX-201): `execution OK · comparability OK · cost not
 * varied · sample 2 windows` shape, built from check + status + basis
 * (`[SUY RA]` wording except where the hi-fi `recover` string matches).
 */
export function diagnosisPart(row: AiNativeDiagnosisRow): string {
  const status = row.status;
  switch (row.check) {
    case "COST_VARIED":
      if (status === "OK") return "cost varied";
      if (status === "ISSUE") return "cost uncontrolled";
      return row.basis.includes("COST_NOT_VARIED") ? "cost not varied" : `cost ${status}`;
    case "SAMPLE": {
      const sets = row.basis.map((code) => /^WINDOW_SETS_([0-9]+)$/.exec(code)?.[1]).find((value) => value !== undefined);
      return sets !== undefined && status === "OK" ? `sample ${sets} windows` : `sample ${status}`;
    }
    case "EXECUTION": {
      /* S12-A3 W2B (F10b): the engine's order refusals, read by the server from the Hub; a refused run is not a run without a signal. */
      if (row.basis.includes("EVERY_ORDER_REFUSED")) {
        return `computation COMPLETED · every order refused (${row.basis.find((code) => code.startsWith("REJECT_")) ?? "code not published"})`;
      }
      if (row.basis.includes("SOME_ORDERS_REFUSED")) return `execution ${status} · some orders refused`;
      if (row.basis.includes("REFUSAL_FACTS_NOT_PUBLISHED")) return `execution ${status} · refusal facts not published`;
      return `execution ${status}`;
    }
    default:
      return `${row.check.toLowerCase()} ${status}`;
  }
}

export function diagnosisText(rows: readonly AiNativeDiagnosisRow[]): string {
  return rows.map(diagnosisPart).join(" · ");
}

/** The basis codes of every diagnosis row, verbatim, for the title. */
export function diagnosisBasis(rows: readonly AiNativeDiagnosisRow[]): string {
  return rows.map((entry) => `${entry.check} ${entry.status}${entry.basis.length > 0 ? ` ${entry.basis.join(" ")}` : ""}`).join(" · ");
}

/** One exposure unit: `rrun_… · historical · 2 rows · EXPOSED · holdout · NOT_TRACKED · per evaluation unit` (D-11). */
export function exposureUnitText(unit: AiNativeExposureUnit, runtime: string | null): string {
  const lane = unit.lane === "CURRENT_SOURCE" ? "current-source" : unit.lane === "HISTORICAL" ? "historical" : "lane not scoped";
  const inherited = unit.inherited_from ? ` · inherited from ${unit.inherited_from.alpha_version_id ?? unit.inherited_from.draft_id ?? unit.inherited_from.alpha_id ?? "a parent source"}` : "";
  return `${runLabel(unit.run_id, runtime)} · ${lane} · ${unit.rows} rows · ${unit.policy} · holdout · ${unit.holdout}${inherited} · per evaluation unit`;
}

/** The comparison rows: `w3 · a.w3 × b.w3 · CONFOUNDED`, or the typed absence. */
export function comparisonLines(readout: AiNativeReadout): { value: string; title: string }[] | { absence: string } {
  const comparisons = readout.comparisons;
  if (!Array.isArray(comparisons)) return { absence: comparisons.absence };
  return comparisons.map((pair) => {
    const value = `${pair.window_key} · ${pair.baseline_node_key} × ${pair.candidate_node_key} · ${pair.comparability.status}`;
    const uncontrolled = pair.comparability.uncontrolled_differences;
    const intended = pair.comparability.intended_differences;
    return {
      value,
      title: `${value} · intended ${intended.length > 0 ? intended.join(" ") : "none"} · uncontrolled ${uncontrolled.length > 0 ? uncontrolled.join(" ") : "none"}`,
    };
  });
}

/* ------------------------------------------------------------ the rows */

export interface ReadoutContext {
  /** The review state on screen: a polled attempt may be newer than the readout. */
  review: AiNativeReviewState;
  profile: AiNativeAlphaProfile | null;
  /** S12-P24 (QF-05-12): the pinned run's own reads; absent in a caller that has none. */
  run?: RunFacts;
}

// S12-P24 (QF-05-12, F40)
/** What the screen already read of the pinned run, in the lane it shows. */
export interface RunFacts {
  runId: string | null;
  lane: ReadLane;
  hub: ReadSlot<EvidenceHub>;
  window: ReadSlot<RunWindow>;
  equitySample: ReadSlot<SeriesSampleRead>;
  transitions: ReadSlot<TransitionsRead>; // S12-P29
}

const NO_RUN = "UNBOUND · no run selected";
const OTHER_LANE = "NOT_READ · historical lane fact · this view reads current-source";
/* S12-P29 (QF-05-12): this replaced `ON_REPLAY · modelled events are read on Replay`, which a run with `route_capabilities.execution_events` NOT_PUBLISHED contradicted. */
export const MODELLED_NOT_IN_HUB = "NOT_PUBLISHED · core.native_execution not in this Hub · Open replay shows what this run published";

/** The pins the run was admitted with, or why none is shown. */
function paramsRow(run: RunFacts): ReadoutRow {
  const why = "the pins of the admitted requested spec · parameter_space_overrides · a plan's pins become these at compile · a searched value is read on Freeze";
  if (run.runId === null) return row("params", NO_RUN, true, why);
  if (run.window.state === "refused") return row("params", "NOT_READ · requested spec not readable", true, run.window.refusal.message);
  if (run.window.state !== "ready") return row("params", "reading the requested spec", true, why);
  const { pins } = run.window.value;
  return pins.length > 0 ? row("params", pins.map((pin) => `${pin.name} ${pin.value}`).join(" · "), false, why) : row("params", "NOT_RECORDED · no pin in the requested spec", true, why);
}

/** S12-P29 (QF-05-12): the current-source lane's modelled events, the retained transition ledger as it answers: target transitions settled at the close, never fills. */
function retainedModelledValue(slot: ReadSlot<TransitionsRead>): { value: string; absent: boolean; why: string } {
  const why = "GET current-source/replay/transitions · target transitions settled at the close · modelled, not fills, not broker state · Open replay reads the ledger";
  if (slot.state === "refused") return { value: "NOT_READ · the transition ledger is not readable", absent: true, why: slot.refusal.message };
  if (slot.state !== "ready") return { value: "reading the transition ledger", absent: true, why };
  const answer = slot.value;
  if (answer.schema_version === "research.current-source-not-applicable.v1") return { value: `NOT_APPLICABLE · ${answer.availability.reason_code ?? "no reason published"}`, absent: true, why };
  if (answer.schema_version !== "research.current-source-replay-transitions.v1") return { value: "NOT_READ · the transition ledger is not readable", absent: true, why };
  if (answer.availability.state !== "AVAILABLE") return { value: `${answer.availability.state} · ${answer.availability.reason_code ?? "no reason published"}`, absent: true, why };
  if (answer.source_transition_count === null) return { value: "AVAILABLE · transition count not published", absent: true, why };
  return { value: `target transitions ${answer.source_transition_count} · settled at the close · modelled · not a fill`, absent: false, why: `${why} · ${answer.semantics}` };
}

/** The current-source lane reads its transition ledger; the historical lane reads the Hub's native execution facts (never broker events), or says the Hub has none. */
function modelledRow(run: RunFacts): ReadoutRow {
  const entry = (value: string, absent: boolean, why: string): ReadoutRow => ({ ...row("modelled", value, absent, why), label: "modelled events" });
  const why = "core.native_execution of the Evidence Hub · modelled, not broker state · Open replay shows what this run published";
  if (run.runId === null) return entry(NO_RUN, true, why);
  if (run.lane !== "HISTORICAL") {
    const retained = retainedModelledValue(run.transitions);
    return entry(retained.value, retained.absent, retained.why);
  }
  if (run.hub.state === "refused") return entry("NOT_READ · Evidence Hub not readable", true, run.hub.refusal.message);
  if (run.hub.state !== "ready") return entry("reading the Evidence Hub", true, why);
  const native = run.hub.value.core.native_execution;
  if (!native) return entry(MODELLED_NOT_IN_HUB, true, "this Hub publishes no native_execution · a fixed run has no event ledger · the current-source lane reads a retained one · nothing is rebuilt here");
  return entry(`fills ${native.fills_count} · orders ${native.orders_count ?? "not published"} · modelled · ${native.replay_authority}`, false, why);
}

/**
 * The Hub's `core.fold_navigation` as published: its availability, count and observed set. An observed set is
 * neither a fold plan nor an out-of-sample claim: with the fixed-window limit on the readout the row says so.
 */
function foldRow(readout: AiNativeReadout, run: RunFacts): ReadoutRow {
  const why = "core.fold_navigation of the Evidence Hub · an observed set, not a fold plan";
  if (run.runId === null) return row("fold", NO_RUN, true, why);
  if (run.lane !== "HISTORICAL") return row("fold", OTHER_LANE, true, why);
  if (run.hub.state === "refused") return row("fold", "NOT_READ · Evidence Hub not readable", true, run.hub.refusal.message);
  if (run.hub.state !== "ready") return row("fold", "reading the Evidence Hub", true, why);
  const folds = run.hub.value.core.fold_navigation;
  if (!folds) return row("fold", "NOT_PUBLISHED · core.fold_navigation not in this Hub", true, why);
  if (folds.availability.state !== "AVAILABLE") return row("fold", `${folds.availability.state} · ${folds.availability.reason_code ?? "no reason published"}`, true, why);
  const fixed = readout.limits.includes("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM");
  const count = folds.published_fold_count === null ? "count not published" : `${folds.published_fold_count} published`;
  const observed = folds.observed_folds.length > 0 ? `observed ${folds.observed_folds.join(" ")}` : "none observed";
  return row("fold", `AVAILABLE · ${count} · ${observed}${fixed ? " · Hub navigation entry · fixed windows · no OOS claim" : ""}`, false, fixed ? `${why} · FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM` : why);
}

/**
 * S12-A3 W2B (F10b, A3 §7.4): the engine's order refusals as the Hub publishes them (`core.execution_refusals`). A run
 * whose every order was refused completes with flat equity; this row says so instead of letting it read as no signal.
 * A Hub without the block is its typed absence, never a zero; nothing is inferred from equity.
 */
function ordersRow(run: RunFacts): ReadoutRow {
  const entry = (value: string, absent: boolean, why: string): ReadoutRow => ({ ...row("orders", value, absent, why), label: "engine orders" });
  const why = "core.execution_refusals of the Evidence Hub · the engine's own refusals over the child tape · counted, never inferred from equity";
  if (run.runId === null) return entry(NO_RUN, true, why);
  if (run.lane !== "HISTORICAL") return entry(OTHER_LANE, true, why);
  if (run.hub.state === "refused") return entry("NOT_READ · Evidence Hub not readable", true, run.hub.refusal.message);
  if (run.hub.state !== "ready") return entry("reading the Evidence Hub", true, why);
  const refusals = run.hub.value.core.execution_refusals;
  if (!refusals) return entry("NOT_PUBLISHED · core.execution_refusals not in this Hub", true, `${why} · this run's source did not publish it`);
  if (refusals.state !== "PUBLISHED" || refusals.rejected_orders === null || refusals.filled_bars === null) {
    return entry(`NOT_PUBLISHED · ${refusals.reason_code ?? "no reason published"}`, true, why);
  }
  const codes = refusals.reject_codes.map((code) => code.name ?? `REJECT_CODE_${code.code}`).join(" ");
  const scope = `${why} · ${refusals.scope} · a refused target is retried on every later bar, so refusals count attempts`;
  if (refusals.rejected_orders === "0") return entry(`no order refused · ${refusals.filled_bars} bars filled`, false, scope);
  const refused = `${refusals.rejected_orders} refused on ${refusals.rejected_bars ?? "bars not published"} bars`;
  if (refusals.filled_bars === "0") return entry(`every order refused (${codes}) · ${refused} · 0 bars filled · not a run without a signal`, false, scope);
  return entry(`${refused} · ${refusals.filled_bars} bars filled · ${codes}`, false, scope);
}

/** How the EQUITY_OOS series was sampled, as the series itself publishes it; a series the Hub does not offer keeps its reason. */
function samplingRow(run: RunFacts): ReadoutRow {
  const why = "source_sample of GET evidence/series · EQUITY_OOS · render only, never recomputed from a sampled series";
  if (run.runId === null) return row("sampling", NO_RUN, true, why);
  if (run.lane !== "HISTORICAL") return row("sampling", OTHER_LANE, true, why);
  if (run.hub.state === "refused") return row("sampling", "NOT_READ · Evidence Hub not readable", true, run.hub.refusal.message);
  if (run.hub.state !== "ready") return row("sampling", "reading the Evidence Hub", true, why);
  const link = run.hub.value.series.find((item) => item.kind === "EQUITY_OOS") ?? null;
  if (link === null) return row("sampling", "NOT_PUBLISHED · no EQUITY_OOS series in this Hub", true, why);
  if (link.availability.state !== "AVAILABLE") return row("sampling", `${link.availability.state} · ${link.availability.reason_code ?? "no reason published"}`, true, why);
  if (run.equitySample.state === "refused") return row("sampling", "NOT_READ · the sampled series is not readable", true, run.equitySample.refusal.message);
  if (run.equitySample.state !== "ready") return row("sampling", "reading the series", true, why);
  const answer = run.equitySample.value;
  if (answer.kind === "other-revision") return row("sampling", "NOT_READ · the series answered at another revision", true, why);
  if (answer.sample === null) return row("sampling", "NOT_PUBLISHED · no source_sample on this series", true, why);
  const { sampling, emitted_point_count, source_observation_count } = answer.sample;
  return row("sampling", `EQUITY_OOS · ${sampling ?? "sampling not published"} · ${emitted_point_count} of ${source_observation_count ?? "count not published"} points`, false, why);
}

/** The five rows (S12-A3 W2B adds `orders`); each title names the run, and a batch readout, which covers many runs, says in the value that these are the pinned run's. */
function runFactRows(readout: AiNativeReadout, run: RunFacts): ReadoutRow[] {
  const rows = [paramsRow(run), modelledRow(run), ordersRow(run), foldRow(readout, run), samplingRow(run)];
  if (run.runId === null) return rows;
  const label = runLabel(run.runId, readout.source_kind);
  return rows.map((item) => {
    const value = isBatch(readout) && !item.absent ? `${item.value} · pinned run ${label}` : item.value;
    return { ...item, value, title: `${value}${item.title.slice(item.value.length)} · ${label}` };
  });
}
// end S12-P24

/** The assessment the review produced, when the profile holds it. */
export function reviewAssessment(readout: AiNativeReadout, profile: AiNativeAlphaProfile | null): AiNativeAssessment | null {
  const id = readout.review.output?.assessment_id ?? null;
  if (id === null || profile === null) return null;
  return profile.assessments.find((record) => record.record_id === id) ?? null;
}

/**
 * Every row of the readout card (`S05:53-64` mapping), each a value or a
 * typed absence: question, scope, ran (+ nodes, runs, failed), sourced,
 * pair, diagnosis, keep, limits, rivals, next, assessment, exposure, review.
 */
export function readoutRows(readout: AiNativeReadout, context: ReadoutContext): ReadoutRow[] {
  const runtime = readout.source_kind;
  const rows: ReadoutRow[] = [];
  const ready = context.review === "READY" || context.review === "STALE";
  const output = ready ? readout.review.output : null;

  rows.push(
    "absence" in readout.question
      ? row("question", readout.question.absence, true, "the experiment recorded no question or hypothesis")
      : row("question", readout.question.text, false, readout.question.from === "EXPERIMENT_QUESTION" ? "experiment question · verbatim" : "experiment hypothesis · verbatim"),
  );

  const scope = readout.scope;
  const scopeParts = [
    scope.experiment_id ?? "no experiment",
    scope.plan_revision_id ?? null,
    scope.node_id ? `node ${scope.node_id}` : null,
    scope.run_ids.length > 0 ? scope.run_ids.map((id) => runLabel(id, runtime)).join(" · ") : "no run in scope",
    scope.lane ? (scope.lane === "CURRENT_SOURCE" ? "current-source" : "historical") : null,
  ].filter((part): part is string => part !== null);
  rows.push(row("scope", scopeParts.join(" · "), scope.run_ids.length === 0, `selection ${readout.selection_source}${readout.selection_absence ? ` · ${readout.selection_absence}` : ""}`));

  if ("absence" in readout.ran) {
    const runs = readout.ran.run_ids.map((id) => runLabel(id, runtime));
    rows.push(row("ran", `${readout.ran.absence} · ${runs.length > 0 ? `pinned run ${runs.join(" · ")}` : "no run pinned"}`, true, "no experiment in this scope · the pinned run only"));
  } else {
    const ran = readout.ran;
    rows.push(
      ran.counts
        ? row("counts", countsText(ran.counts), false, "canonical counts · reuse adds no sample")
        : row("ran", ran.runs.length > 0 ? ran.runs.map((run) => `${runLabel(run.run_id, runtime)} · ${run.link_kind}`).join(" · ") : "no run linked yet", ran.runs.length === 0, "probe · no batch counts"),
    );
    if (ran.counts) {
      /* The node table of the hi-fi as one row: node · state · run · link (a node without a run says so). */
      rows.push(row("ran", ran.nodes.length > 0 ? ran.nodes.map((node) => nodeLine(node, runtime)).join(" | ") : "no node in the head revision", ran.nodes.length === 0, "nodes of the head revision · states as the server derived them"));
      /* UXB-T080: each run once, with every node that uses it. */
      rows.push(
        row(
          "runs",
          ran.runs.length > 0 ? ran.runs.map((run) => `${runLabel(run.run_id, runtime)} · ${run.link_kind} · ${run.node_keys.join(" ")}`).join(" | ") : "no run linked yet",
          ran.runs.length === 0,
          "each run once with the nodes that use it · a reused run is not independent",
        ),
      );
    }
    const failed = failedNodes(readout);
    if (failed.length > 0) rows.push(row("failed", failed.map((node) => nodeLine(node, runtime)).join(" | "), true, "no run · no evidence for these nodes · nothing rerun"));
  }

  rows.push(
    readout.sourced.length > 0
      ? {
          ...row(
            "sourced",
            readout.sourced.map((entry) => `${entry.value.metric_id} · ${c06Text(entry.value)}`).join(" | "),
            false,
            readout.sourced.map((entry) => `${entry.record_id} · ${entry.check.method}${entry.check.revision ? ` ${entry.check.revision}` : ""} · ${entry.author_source} ${entry.review_status}`).join(" | "),
          ),
          sources: readout.sourced.flatMap((entry) => (entry.run_id ? [{ record_id: entry.record_id, run_id: entry.run_id, evidence_ref: entry.value.state === "PRESENT" ? entry.value.evidence_ref : null }] : [])), // S12-P24 (QF-05-13); A3-G F48 locator
        }
      : readout.limits.includes("EVIDENCE_PENDING") || context.review === "WAITING_EVIDENCE"
        ? row("sourced", PENDING_RUN_EVIDENCE, true, "no checked value · evidence pending · nothing is a verdict")
        : row("sourced", "NOT_RECORDED · no checked value in this scope", true, "a value enters only through a checked observation"),
  );
  if (context.run) rows.push(...runFactRows(readout, context.run)); // S12-P24 (QF-05-12)

  const pairs = comparisonLines(readout);
  if ("absence" in pairs) rows.push(row("pair", pairs.absence, true, "no comparator in this scope"));
  else pairs.forEach((pair, index) => rows.push({ key: `pair-${index}`, label: index === 0 ? "pair" : "", value: pair.value, absent: false, title: pair.title }));

  rows.push(
    readout.diagnosis.length > 0
      ? row("diagnosis", diagnosisText(readout.diagnosis), false, diagnosisBasis(readout.diagnosis))
      : row("diagnosis", "NOT_EVALUATED", true, "no diagnosis row in this readout"),
  );

  rows.push(
    output && output.keep.length > 0
      ? row("keep", output.keep.map((item) => item.text).join(" · "), false, AGENT_TEXT, true)
      : output
        ? row("keep", "NOT_RECORDED · the review kept nothing", true, "a READY review with no keep item")
        : row("keep", "NOT_EVALUATED · no ready review", true, "what to keep comes from a READY review"),
  );
  rows.push(row("limits", readout.limits.length > 0 ? limitsText(readout) : "NOT_RECORDED · no limit code", readout.limits.length === 0, `deterministic limit codes · ${readout.limits.join(" ") || "none"}`));
  if (output && output.limits.length > 0) {
    rows.push({ key: "limits-review", label: "", value: output.limits.map((item) => item.text).join(" · "), absent: false, title: `${output.limits.map((item) => item.text).join(" · ")} · ${AGENT_TEXT}`, prose: true });
  }

  const assessment = reviewAssessment(readout, context.profile);
  rows.push(
    assessment
      ? row("rivals", assessment.rivals.length > 0 ? assessment.rivals.join(" · ") : "no rival named", assessment.rivals.length === 0, `from ${assessment.record_id} · review ${assessment.review_status}`)
      : row("rivals", "NOT_EVALUATED · no assessment from a ready review", true, "rivals come from the review's assessment"),
  );
  rows.push(
    output?.next_test
      ? row("next", `${output.next_test.question} · ${output.next_test.reason}`, false, AGENT_TEXT, true)
      : output
        ? row("next", "NOT_RECORDED · the review named no next test", true, "a READY review with no next test")
        : row("next", "NOT_EVALUATED · no ready review", true, "the next test comes from a READY review"),
  );
  rows.push(
    assessment
      ? row("assessment", `${assessment.evidence_status} · review ${assessment.review_status}`, false, `${assessment.record_id} · evidence status and review status are separate · never upgraded here`)
      : output?.assessment_id
        ? row("assessment", `${output.assessment_id} · not in the loaded profile`, true, "the profile page holds the record")
        : row("assessment", "NOT_RECORDED · no assessment in this scope", true, "an assessment comes from a review or Save lesson"),
  );

  rows.push(
    readout.exposure.length > 0
      ? row("exposure", readout.exposure.map((unit) => exposureUnitText(unit, runtime)).join(" | "), false, "exposure ledger · one unit per run and lane")
      : row("exposure", "nothing delivered to the model · holdout · NOT_TRACKED", true, "exposure ledger · no unit in this scope"),
  );
  rows.push(reviewRow(readout, context.review));
  rows.push(row("receipt", `readout · ${readout.complete ? "complete" : "complete false"} · ${readout.source_kind ?? "source not named"}`, readout.source_kind === null, `as of ${new Date(readout.as_of_utc_ms).toISOString()} · derived from persisted rows`));
  return rows;
}

/** The review row: state, attempt and budget verbatim; STALE says why. */
export function reviewRow(readout: AiNativeReadout, state: AiNativeReviewState): ReadoutRow {
  const review = readout.review;
  const attempt = review.review_id ? ` · ${review.review_id} · attempt ${review.ordinal ?? "not numbered"}` : "";
  const budget = ` · attempts used ${review.budget.used} of ${review.budget.limit}`;
  const axis = reviewAxisText(state); // S10 lead (PV14, F13-03): an unknown review state reads the typed words, never the raw value
  const words = state === "STALE" ? REVIEW_STALE_LINE : axis.known ? `${state} · ${REVIEW_CHIP[state]?.label ?? state}` : axis.text;
  const value = `${words}${attempt}${budget}`;
  return { key: "review", label: "review", value, absent: state !== "READY", title: `${value} · a review never reruns QuantBT` };
}

/* -------------------------------------------------- the review action */

/** `Request review` before any attempt, `Retry review` after (D-3). */
export function reviewActionLabel(readout: AiNativeReadout | null): string {
  return readout && readout.review.review_id !== null ? RETRY_REVIEW : REQUEST_REVIEW;
}

/** The scope a review request names: the readout's own experiment / node, or its runs when no experiment. */
export function reviewScopeOf(readout: AiNativeReadout): { experiment_id?: string; node_id?: string; run_ids?: string[] } {
  if (readout.scope.experiment_id) {
    return { experiment_id: readout.scope.experiment_id, ...(readout.scope.node_id ? { node_id: readout.scope.node_id } : {}) };
  }
  return readout.scope.run_ids.length > 0 ? { run_ids: readout.scope.run_ids.slice(0, 9) } : {};
}

/** 409 REVIEW_EVIDENCE_NOT_READY: the per-run readiness the server read, verbatim. */
export function evidenceReadLines(details: AiNativeMemoryErrorDetails | null, runtime: string | null): string[] {
  return (details?.evidence_read ?? []).map(
    (read) => `${runLabel(read.run_id, runtime)} · ${read.readiness} · availability ${read.availability_state ?? "not published"} · revision ${read.revision ?? "not published"}`,
  );
}

/** 409 REVIEW_BUDGET_EXHAUSTED: the budget facts verbatim. */
export function budgetLine(details: AiNativeMemoryErrorDetails | null): string | null {
  return details?.budget ? `attempts used ${details.budget.used} of ${details.budget.limit}` : null;
}

/** A finding refusal's facts (check, metric, cited and read revisions), verbatim. */
export function findingFacts(details: AiNativeMemoryErrorDetails | null): string | null {
  if (!details) return null;
  const parts = [
    details.check ? `check ${details.check}` : null,
    details.metric_id ? `metric ${details.metric_id}` : null,
    details.expected_revision !== undefined ? `cited revision ${details.expected_revision ?? "not published"}` : null,
    details.read_revision !== undefined ? `Hub revision ${details.read_revision ?? "not published"}` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/* ------------------------------------------------------ live words */

/** `[SUY RA]` the receipt of a review request, said once. */
export function reviewReceiptLine(receipt: AiNativeReviewAttemptReceipt): string {
  return `review requested · ${receipt.review_id} · attempt ${receipt.ordinal} · ${receipt.state} · QuantBT runs created ${receipt.quantbt_runs_created}${receipt.replayed ? " · replayed" : ""}`;
}

/** `[SUY RA]` one review state move, said once. */
export function reviewMoveLine(reviewId: string, state: AiNativeReviewState): string {
  return state === "STALE" ? `${reviewId} · ${REVIEW_STALE_LINE}` : `${reviewId} · ${state} · ${REVIEW_CHIP[state]?.label ?? state}`;
}

/**
 * The `recover` chat facts, composed from the readout only (counts, the nodes
 * without a run, `nothing was rerun`); `[SUY RA]` except the hi-fi phrases.
 */
export function recoverText(readout: AiNativeReadout): string {
  const counts = !("absence" in readout.ran) ? readout.ran.counts : null;
  const failed = failedNodes(readout).map((node) => `${node.label ?? node.node_key} ${node.state}`);
  const ran = counts ? `The batch finished: ${countsText(counts)}${failed.length > 0 ? ` (${failed.join(", ")} · no run, no evidence)` : ""}.` : "The probe finished.";
  return `${ran} The review turn failed on the provider, so the readout below is from the published lanes only; nothing was rerun. Next: retry the review, not the runs.`;
}

/* ------------------------------------------------- Save lesson extras */

export const ROLES: readonly AiNativeObservationRole[] = ["FINDING", "STRENGTH", "LIMIT"];
export const ROLE_WORD: Record<AiNativeObservationRole, string> = { FINDING: "finding", STRENGTH: "strength", LIMIT: "limit" };

export const DECISION_KINDS: readonly AiNativeDecisionKind[] = ["CONTINUE", "PAUSE", "DEPRIORITIZE", "REVISE", "ACCEPT_FOR_NEXT_TEST"];
/** `[SUY RA]` the decision-draft form's words. */
export const RECORD_AS_DECISION = "record as decision draft";
export const DECISION_NO_RATIONALE = "write the rationale first · a decision draft needs one";
export const DECISION_NO_ALPHA = "no alpha pinned · a decision belongs to an alpha profile";

/** The `POST decisions` body of a decision draft, or why it is blocked (client side; the server checks again). */
export function buildDecision(input: {
  alphaId: string | null;
  kind: AiNativeDecisionKind;
  rationale: string;
  refs: AiNativeProfileRef[];
  assessmentIds: readonly string[];
}): { kind: "ok"; body: AiNativeDecisionCreateRequest } | { kind: "blocked"; reason: string } {
  if (input.alphaId === null) return { kind: "blocked", reason: DECISION_NO_ALPHA };
  const rationale = input.rationale.trim();
  if (rationale.length === 0) return { kind: "blocked", reason: DECISION_NO_RATIONALE };
  return {
    kind: "ok",
    body: { alpha_id: input.alphaId, decision: input.kind, rationale, refs: input.refs.slice(0, 16), assessment_ids: [...input.assessmentIds].slice(0, 16) },
  };
}

// S12-P10 (A2 §9.8, QF-BE-11): the person's assessment from the Save lesson form.
/* Every status the contract allows, in its order (the Record keeps the list complete against the contract enum). */
const ASSESSMENT_STATUS_SET: Record<AiNativeAssessmentEvidenceStatus, true> = { PENDING: true, INCONCLUSIVE: true, SUPPORTED_IN_SCOPE: true, CONTRADICTED_IN_SCOPE: true };
export const ASSESSMENT_STATUSES = Object.keys(ASSESSMENT_STATUS_SET) as AiNativeAssessmentEvidenceStatus[];
/** `[SUY RA]` the assessment form's words. */
export const RECORD_AS_ASSESSMENT = "record as assessment";
export const ASSESSMENT_RULE = "SUPPORTED_IN_SCOPE · CONTRADICTED_IN_SCOPE need at least one cited observation with a present value · the server checks it on save";
export const ASSESSMENT_NEEDS = "type the hypothesis, choose the evidence status and type the reasoning first";
export const ASSESSMENT_NO_ALPHA = "no alpha pinned · an assessment belongs to an alpha profile";

/** One rival per non-empty line, trimmed; none typed → none sent. */
export function rivalLines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
}

/**
 * The `POST assessments` body as typed, or why it is blocked: hypothesis, status and reasoning are the person's; the cited
 * observations are sent as checked (the evidence rule is the server's, 422 ASSESSMENT_EVIDENCE_INSUFFICIENT); scope as an
 * observation of this card (`buildLesson`); refs are the card's receipts.
 */
export function buildAssessment(input: {
  alphaId: string | null;
  hypothesis: string;
  rivals: string;
  observationIds: readonly string[];
  status: AiNativeAssessmentEvidenceStatus | "";
  reasoning: string;
  lane: AiNativeAssessmentCreateRequest["scope"]["lane"];
  refs: AiNativeProfileRef[];
}): { kind: "ok"; body: AiNativeAssessmentCreateRequest } | { kind: "blocked"; reason: string } {
  if (input.alphaId === null) return { kind: "blocked", reason: ASSESSMENT_NO_ALPHA };
  const hypothesis = input.hypothesis.trim();
  const reasoning = input.reasoning.trim();
  if (hypothesis.length === 0 || reasoning.length === 0 || input.status === "") return { kind: "blocked", reason: ASSESSMENT_NEEDS };
  return {
    kind: "ok",
    body: {
      alpha_id: input.alphaId,
      hypothesis,
      rivals: rivalLines(input.rivals),
      observation_ids: [...input.observationIds],
      evidence_status: input.status,
      reasoning_summary: reasoning,
      scope: { lane: input.lane, window: null, fold: null },
      refs: input.refs.slice(0, 16),
    },
  };
}
// end S12-P10

/* --------------------------------------- Propose next experiment (S05:112) */

/**
 * The hi-fi reasons of the three `experiments.prepare` rows, read from the
 * readout facts: a batch reads `claim tested` / `no open question` / `batch
 * finished`, a probe `claim already tested` / `probe already run · propose a
 * new test on 04` (or `run sealed · evidence pending`) / `no batch on this run`.
 */
export function prepareReasons(readout: AiNativeReadout | null, evidenceReadable: boolean): { test: string; probe: string; batch: string } {
  const pending = readout === null ? !evidenceReadable : readout.limits.includes("EVIDENCE_PENDING");
  if (readout !== null && isBatch(readout)) {
    return { test: "claim tested", probe: "no open question", batch: pending ? "batch finished · evidence pending" : "batch finished" };
  }
  return { test: "claim already tested", probe: pending ? "run sealed · evidence pending" : "probe already run · propose a new test on 04", batch: "no batch on this run" };
}
