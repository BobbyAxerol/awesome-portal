/**
 * Screen 04 — Evidence Flow hub (P13 + RS-02).
 *
 * One hub, one cursor, seven tabs. The composition is the hi-fi's; what fills
 * it is only what the two generated contracts publish, and every panel the
 * source does not answer keeps its frame and says which kind of silence it is
 * (DQ-14).
 *
 * Numbers arrive as exact decimal strings. A tile shows them rounded by unit
 * (DQ-08: currency 2 dp grouped, a fraction as a percentage with 2 dp, a count
 * as an integer) and keeps the server's exact string in its title and in what
 * the reader copies. Nothing here recomputes a certificate from stage caps, a
 * return from an equity curve or a month from a day.
 *
 * The chart library lives in `EvidenceCharts.tsx` behind `React.lazy`, so the
 * route paints strip, header and tabs before ECharts is fetched (spec 04 §11).
 */

import { Component, createContext, lazy, Suspense, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { aiNativeEntryPath, ENTRY_LINK_TITLES } from "../features/ai-native/state/returnContext";
import { lineageHref } from "./LineageLink";
import { ResearchScopedLineageLink as LineageLink, ResearchScopedLink as Link } from "./ResearchScopedLink";
import { RunExitBar } from "./RunExitBar";
import { RunDeclarationRead } from "./RunDeclarationRead";
import { isEndedWithoutEvidence, phaseOfStatus, runStatusWord, runTerminalState, stageChip, type RunPhase } from "./runTerminalState";
import { libraryHref, newRunHref, progressHref, rcHref, reportHref } from "./runLinks";
import { trialLabel, trialTitle } from "./trialLabel";
import { humanise, humaniseTokens } from "./humanise";
import { AtlasSummaryCard, StageSummaryCard } from "./hubStageSummary";
import { NativeExecutionPanel } from "./NativeExecutionPanel";
import { useCitedTile } from "./citedMetric"; // A3-W2C F48
import {
  WINDOW_BEHAVIOUR,
  WINDOW_EXPOSURE,
  WINDOW_HERO,
  authorityWords,
  benchmarkCurve,
  blockAbsence,
  distributionSeries,
  episodeRows,
  factAvailable,
  factOf,
  factText,
  factTitle,
  monthlySeries,
  samplingLine,
  strategyCurve,
  underwater,
  completeWindowOf,
  windowScopeFor,
  windowSourceOf,
  windowWords,
  type MetricRow,
} from "./windowAnalyticsView";
import { analyticsOf, type WindowExecutionPage } from "./windowExecutionClient";
import { IDLE_WINDOW_ANALYTICS, type WindowAnalyticsController } from "./useWindowAnalytics";

import { usePresentation } from "../app/presentation";
import { RefusalNote, ResearchPanel } from "./ResearchPanel";
import {
  WITHHELD_WORDS,
  enrichedAbsenceOf,
  enrichedOf,
  isAvailable,
  unavailableReason,
  type Availability,
  type CurrentSourceClaimFact,
  type CurrentSourceClaimStrip,
  type CurrentSourceEvidence,
  type CurrentSourceEvidenceSeries,
  type CurrentSourceFoldVerdicts,
  type CurrentSourceNotApplicable,
  type EquityPoint,
  type FoldBoundary,
  type EvidenceHub,
  type EvidenceRefusal,
  type EvidenceSeries,
  type FoldNavigation,
  type Lifecycle,
  type Metric,
  type MonthlyReturnPoint,
  type OosPerformance,
  type PerformanceMetric,
  type RetainedSeriesKind,
  type RetainedAnalytics,
  type SeriesKind,
} from "./evidenceClient";
import {
  EVIDENCE_STAGES,
  serializeCursor,
  type EvidenceCursor,
  type EvidenceStage,
  type HandoffTarget,
} from "./evidenceCursor";
import { DEFAULT_WINDOW, type EvidenceWindow } from "./evidenceWindow";
import { runScreenHref } from "./runScreenHref";
import { CURRENT_SOURCE_LANE_COPY, reasonCodeSentence, refusalDetail } from "./researchRefusal";
import { claimToken, foldShort, formatBytes, formatMetric, shortDigest } from "./researchFormat";
import { ARTIFACT_NO_READER, ArtifactsTable } from "./RunProgress";
import type { PassportSlot, RetainedSeriesSlot, SeriesSlot } from "./useEvidence";
import { isRetainedAnswer, retainedReadiness, type RunIdentitySlot } from "./retainedLane";
import type { ResearchState } from "./state";
import { InfoMark } from "../components/InfoMark";
import { smokeMotionAllowed } from "../execution/smokeMotion";
import { ShortId } from "./ShortId";
import { AnalyticsAbsentLine, BehaviorV2, StrategyBenchmarkFigure, v2Absence, v2Of } from "./analyticsV2";
import { deepestSpan, enrichedBlock, readIsFacts, windowBands, type EnrichedAnalysis, type WindowBand } from "./enrichedAnalysis";
import { EnrichedAbsenceLine } from "./enrichedAvailability";
import { companionRead, derivationTitle, derivedHeadline, derivationOf, monthCoverage, type MonthFacts } from "./allTimeSeries";
import {
  DrawdownEpisodes,
  EnrichedChip,
  EnrichedRefusedLine,
  enrichedAsCore,
  enrichedDistribution,
  enrichedAbsence,
  enrichedMonthly,
  IsWindowPanel,
  isTiles,
  underwaterPoints,
  type EnrichedMonthPoint,
} from "./enrichedPanels";

/* The chart chunk. Five entry points, one module, fetched once. */
const EquityChart = lazy(() => import("./EvidenceCharts").then((m) => ({ default: m.EquityChart })));
const DrawdownChart = lazy(() => import("./EvidenceCharts").then((m) => ({ default: m.DrawdownChart })));
const StrategyBenchmarkChart = lazy(() => import("./EvidenceCharts").then((m) => ({ default: m.StrategyBenchmarkChart })));
const DistributionChart = lazy(() => import("./EvidenceCharts").then((m) => ({ default: m.DistributionChart })));
const UnderwaterStrip = lazy(() => import("./EvidenceCharts").then((m) => ({ default: m.DrawdownChart })));
const InstitutionalEvidenceSuite = lazy(() => import("./InstitutionalEvidenceSuite").then((m) => ({ default: m.InstitutionalEvidenceSuite })));

/**
 * A UTC instant the way the HiFi writes one that carries a time:
 * `2026-08-12 04:18Z`. (The chart chunk has its own copy so this route chunk
 * does not import it.)
 */
function utcZ(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "";
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}Z`;
}

/* --------------------------------------------------------------- verbatim */

/** Spec 04 §9 — the sentences that must not be paraphrased. */
export const CERT_TOOLTIP = "min of stage caps — S1 holdout seal binds";
export const WINDOW_DISCLOSURE = "headline = OOS only";
/** The rule behind the short scope label — tooltip text, never printed. */
export const WINDOW_DISCLOSURE_RULE = "IS and holdout never enter the headline row.";
export const DRAWER_FOOTER =
  "identity pinned at submit — the run read exactly this snapshot; Data Catalog module is SOON.";
export const COPY_LINK_IDLE = "copy evidence link";
export const COPY_LINK_DONE = "✓ evidence link copied";
/** Spec 04 §28. */
export const CHART_ENGINE_UNAVAILABLE = "chart engine unavailable — numbers unaffected";

/** HiFi tab grammar: glyph or stage number, uppercase name. */
const STAGE_TAB: Record<EvidenceStage, { num: string; name: string }> = {
  summary: { num: "◈", name: "Summary" },
  split: { num: "S1", name: "Split" },
  search: { num: "S2", name: "Search" },
  freeze: { num: "S3", name: "Freeze" },
  execute: { num: "S4", name: "Execute" },
  claim: { num: "S5", name: "Claim" },
  atlas: { num: "◫", name: "Atlas" },
};

/** The HiFi breadcrumb tail for each tab (`crumbMap`). */
export const STAGE_CRUMB: Record<EvidenceStage, string> = {
  summary: "Summary",
  split: "Stage 1 · Split",
  search: "Stage 2 · Search",
  freeze: "Stage 3 · Freeze",
  execute: "Stage 4 · Execute",
  claim: "Stage 5 · Claim",
  atlas: "Atlas",
};

const STAGE_KEY = { split: "S1", search: "S2", freeze: "S3", execute: "S4" } as const;
type PreviewStage = keyof typeof STAGE_KEY;

/** Statuses of a run that will never seal evidence without a new attempt. */
const ENDED_UNSEALED = new Set(["CANCELLED", "FAILED", "RECOVERY_REQUIRED"]);
/** Statuses of a run still on its way to a seal. */
const LIVE = new Set(["DRAFT", "QUEUED", "RUNNING", "SEALING"]);

/**
 * QA S04-U5: a card that scrolls sideways at a narrow width shows it — a soft shadow on the edge that still
 * has content beyond it (the classic local/scroll background pair; no script, no layout).
 */
const SCROLL_SHADOW_STYLE = {
  background: [
    "linear-gradient(to right, var(--paper-raised) 30%, transparent) 0 0 / 40px 100% no-repeat local",
    "linear-gradient(to left, var(--paper-raised) 30%, transparent) 100% 0 / 40px 100% no-repeat local",
    "linear-gradient(to right, var(--scroll-shade), transparent) 0 0 / 14px 100% no-repeat scroll",
    "linear-gradient(to left, var(--scroll-shade), transparent) 100% 0 / 14px 100% no-repeat scroll",
    "var(--paper-raised)",
  ].join(", "),
} as const;

const PANEL_STYLE = {
  borderColor: "var(--line)",
  background: "var(--paper-raised)",
  boxShadow: "var(--shadow-e1)",
} as const;

/* ------------------------------------------------------------------ parts */

/**
 * A fact the server withheld.
 *
 * Each state keeps its own words: `NOT_APPLICABLE` says the question does not
 * arise for this run, `NOT_PUBLISHED` says it does and the source did not
 * answer, `PENDING_SOURCE_CALLBACK` says the answer is still coming. The
 * server's reason code rides in the title.
 */
/**
 * QA S04-U4 (wave 2): while the sealed evidence could not be read (a transport or server failure, not a
 * server answer), a fact that lives in it is unknown — `not read` — and never "not published".
 */
export const LaneReadFailedContext = createContext(false);

export function Withheld({
  availability,
  what,
}: {
  availability: Availability | { state: keyof typeof WITHHELD_WORDS; reason_code: string | null };
  what?: string;
}) {
  const laneReadFailed = useContext(LaneReadFailedContext);
  if (laneReadFailed && availability.state === "NOT_PUBLISHED") return <NotRead phase="not-read" what={what} />;
  /* F1: a token this screen coined itself is shown as a screen note, never as a server code. */
  const local = feLocalAbsenceId(availability.reason_code);
  if (local !== null) return <FeLocalAbsent id={local} what={what} />;
  return (
    <span
      className="mono text-[10px] italic leading-[16px]"
      style={{ color: "var(--ink-faint)" }}
      data-withheld={availability.state}
      data-reason-code={availability.reason_code ?? undefined}
      title={reasonTitle(availability as Availability)}
    >
      {what ? `${humaniseTokens(what)} — ` : ""}
      {WITHHELD_WORDS[availability.state]}
    </span>
  );
}

/**
 * F1 (2_wiring S04 codes): the markers this screen's own lane logic attaches to
 * an absence the lane simply does not carry. They travel inside `Availability`
 * objects (the typed shape every absence component takes) but are not server
 * codes: `Withheld` and `AbsenceNote` print them as a screen-local note.
 */
const FE_LOCAL_ABSENCE_IDS: Record<string, string> = {
  UI_RETAINED_LANE_HAS_NO_FIELD: "retained-lane-has-no-field",
  UI_RETAINED_LANE_HAS_NO_SERIES: "retained-lane-has-no-series",
  UI_HUB_LANE_HAS_NO_BEHAVIOR_ANALYTIC: "hub-lane-has-no-behavior-analytic",
};

function feLocalAbsenceId(code: string | null): string | null {
  return code !== null && Object.prototype.hasOwnProperty.call(FE_LOCAL_ABSENCE_IDS, code) ? FE_LOCAL_ABSENCE_IDS[code]! : null;
}

/**
 * A reason for a person, with its code kept for diagnostics: the RF-05
 * sentence when the shared module has one, else the bare code or state.
 */
export function reasonTitle(availability: Availability): string {
  const sentence = reasonCodeSentence(availability.reason_code);
  if (sentence !== null) return `${sentence} (${availability.reason_code})`;
  /* F1 (FG 04-F): an absence with no served code says so, instead of leaving the
     reader to wonder whether a code was dropped on the way to the screen. */
  if (availability.reason_code === null && availability.state !== "AVAILABLE") {
    return `${availability.state} — the server sent no reason code`;
  }
  return unavailableReason(availability);
}

/**
 * F1 (FG 04-F): a fact this screen has not read yet is not "not published".
 * While the Hub is loading the word is `reading…`; after a refusal it is
 * `not read`. Neither is a server state, so neither carries a reason code.
 */
export function NotRead({ phase, what }: { phase: "loading" | "not-read"; what?: string }) {
  return (
    <span
      className="mono text-[10px] italic leading-[16px]"
      style={{ color: "var(--ink-faint)" }}
      data-withheld="NOT_READ"
      data-read-phase={phase}
      title={phase === "loading" ? "The Evidence Hub is still being read." : "The Evidence Hub was not read, so this fact is unknown."}
    >
      {what ? `${humaniseTokens(what)} — ` : ""}
      {phase === "loading" ? "reading…" : "not read"}
    </span>
  );
}

/**
 * F1 (2_wiring S04 codes): a gap this screen knows about by itself — the lane
 * has no such field, the hub names no trial cursor — shown as what it is, a
 * screen-local note, rather than as a `P13_…` / `UI_…` token that looks like a
 * reason the server sent. `id` stays in a data attribute for diagnostics only.
 */
export function FeLocalAbsent({ id, what, text = "not served for this lane" }: { id: string; what?: string; text?: string }) {
  return (
    <span
      className="mono text-[10px] italic leading-[16px]"
      style={{ color: "var(--ink-faint)" }}
      data-withheld="NOT_SERVED"
      data-fe-absence={id}
      title="Not served by the server for this lane. This is a note from the screen, not a server reason code."
    >
      {what ? `${humaniseTokens(what)} — ` : ""}
      {text}
    </span>
  );
}

/**
 * A withheld fact whose panel has room to say why in words: the state word,
 * then the reason's sentence (DQ-14 — the shell keeps its place and its
 * reason). `extra` is a published fact that makes the reason concrete.
 */
function AbsenceNote({
  availability,
  what,
  extra,
}: {
  availability: Availability;
  what?: string;
  extra?: ReactNode;
}) {
  const laneReadFailed = useContext(LaneReadFailedContext);
  const unread = laneReadFailed && availability.state === "NOT_PUBLISHED";
  const local = feLocalAbsenceId(availability.reason_code);
  const sentence = local !== null || unread ? null : reasonCodeSentence(availability.reason_code);
  return (
    <p
      className="text-[11px] leading-[1.5]"
      style={{ color: "var(--ink-soft)" }}
      data-absence-note={availability.state}
      data-reason-code={local !== null ? undefined : availability.reason_code ?? undefined}
    >
      <Withheld availability={availability} what={what} />
      {sentence !== null ? <span data-reason-sentence> — {sentence}</span> : null}
      {extra ? <> {extra}</> : null}
    </p>
  );
}

/** The panel label grammar of the HiFi: Inter 10px, uppercase, faint. */
function PanelLabel({ children }: { children: ReactNode }) {
  return (
    <h3
      className="text-[10px] font-medium uppercase tracking-[.07em]"
      style={{ color: "var(--ink-faint)", fontFamily: "var(--font-body)" }}
    >
      {children}
    </h3>
  );
}

/** The HiFi identity pill: mono 11px on white, fully rounded. */
function Pill({
  children,
  tone = "var(--ink-soft)",
  background = "var(--paper-raised)",
  border = "var(--line)",
  ...rest
}: {
  children: ReactNode;
  tone?: string;
  background?: string;
  border?: string;
} & Record<string, unknown>) {
  return (
    <span
      className="mono whitespace-nowrap rounded-full border px-2 py-px text-[11px]"
      style={{ color: tone, borderColor: border, background }}
      {...rest}
    >
      {children}
    </span>
  );
}

/** Tone of a run status word. The word itself is rendered exactly. */
function statusTone(status: string): { color: string; background: string } {
  if (status === "READY" || status === "COMPLETED") return { color: "var(--good)", background: "var(--good-bg)" };
  if (status === "FAILED" || status === "RECOVERY_REQUIRED") return { color: "var(--bad)", background: "var(--bad-bg)" };
  if (status === "CANCELLED") return { color: "var(--ink-soft)", background: "var(--paper-sunken)" };
  return { color: "var(--accent)", background: "var(--accent-soft)" };
}

/**
 * The status a hub declares for its run, or null when it does not.
 * `run_identity` is optional during a rolling deployment.
 */
function runStatus(hub: EvidenceHub | null): string | null {
  const status = hub?.core.run_identity?.status;
  return status && isAvailable(status.availability) ? status.value : null;
}

/**
 * RF-05 CG-P13-10/12: the Hub's lifecycle block, when it publishes one. It is
 * the typed answer to "is this run still on its way, or finished, and how" —
 * what `readiness` alone could not say about a cancelled run.
 */
function lifecycleOf(hub: EvidenceHub | null): Lifecycle | null {
  const lifecycle = hub?.lifecycle;
  return lifecycle && isAvailable(lifecycle.availability) ? lifecycle : null;
}

/**
 * The word the status pill prints: the lifecycle's `display_status` — the
 * same vocabulary Screen 01 uses (READY reads COMPLETED) — and, from an older
 * responder without the block, the durable status as sent.
 */
export function statusWord(hub: EvidenceHub | null): { word: string; durable: string | null; vocabulary: string | null } | null {
  const lifecycle = lifecycleOf(hub);
  if (lifecycle !== null && lifecycle.display_status !== null) {
    return { word: lifecycle.display_status, durable: lifecycle.durable_status, vocabulary: lifecycle.vocabulary };
  }
  const durable = runStatus(hub);
  return durable !== null ? { word: durable, durable, vocabulary: null } : null;
}

/**
 * B1: the run's phase from the lifecycle's terminal outcome (the same fact Progress reads as
 * `failed_at`), else its attention phase, else its status word. Null = unknown (in progress).
 */
export function hubPhase(hub: EvidenceHub | null): RunPhase | null {
  const lifecycle = lifecycleOf(hub);
  if (lifecycle !== null) {
    if (lifecycle.phase === "ATTENTION_REQUIRED") return "attention";
    if (lifecycle.phase === "TERMINAL" && lifecycle.terminal_outcome !== null) return phaseOfStatus(lifecycle.terminal_outcome);
    const fromLifecycle = phaseOfStatus(lifecycle.display_status ?? lifecycle.durable_status);
    if (fromLifecycle !== null) return fromLifecycle;
  }
  return phaseOfStatus(runStatus(hub));
}

/** A terminal run that never sealed evidence: the hub holds no metric, series or claim for it. */
function endedWithoutEvidence(hub: EvidenceHub): boolean {
  const phase = hubPhase(hub);
  return phase !== null && isEndedWithoutEvidence(phase) && hub.readiness === "NOT_READY";
}

/* --------------------------------------------------------- claims passport */

/**
 * The spec's claim fields the Hub does not carry. They are named once, as a
 * count with the list in its tooltip (spec 04 §22: "do not hide the chip" is
 * kept by the count, which a reader can focus).
 */
const UNPUBLISHED_CLAIM_FIELDS = [
  "validation_claim",
  "chronological_claim",
  "oos_used_for_selection",
  "holdout_state",
  "causality_claim",
] as const;

/** The HiFi passport label: Inter 10px, weight 500, uppercase, faint. */
const PASSPORT_LABEL = "text-[10px] font-medium uppercase tracking-[.07em]";

function PassportField({
  name,
  children,
  bar = false,
  ...rest
}: { name: string; children: ReactNode; bar?: boolean } & Record<string, unknown>) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-claim-field={name} {...rest}>
      <span className={PASSPORT_LABEL} style={{ color: "var(--ink-faint)" }} title={name}>
        {humanise(name)}
      </span>
      <span
        className="mono text-[12px]"
        style={{
          color: "var(--ink)",
          ...(bar ? { borderLeft: "2px solid var(--accent-2)", paddingLeft: 6 } : {}),
        }}
      >
        {children}
      </span>
    </div>
  );
}

/**
 * The claims passport — the HiFi's white card of label/value cells with the
 * engine note at its right (DQ-02: the HiFi wins on look; spec 04 §2.1 drew a
 * sticky chip strip). It is not sticky: in the HiFi only the tab card sticks.
 *
 * The claim is rendered by its own state, never by its availability:
 * `NOT_ISSUED` with the server's sentence is an answer ("no claim was issued"),
 * not an available claim (FE-S04-01). A certificate chip appears only for a
 * typed `ISSUED` grade: a claim string never earns one.
 */
function ClaimPassport({
  hub,
  state,
  onJump,
  retained = null,
  laneReadiness = null,
}: {
  hub: EvidenceHub | null;
  state: ResearchState;
  onJump: (stage: EvidenceStage) => void;
  /** W3: the sealed retained WFO run's claim strip; null on the P04 lane. */
  retained?: CurrentSourceClaimStrip | null;
  /** W3b: the retained seal's readiness (progress read), printed instead of the P04 hub's. */
  laneReadiness?: string | null;
}) {
  const claim = hub?.claim ?? null;
  const certificate = claim?.methodology_certificate ?? null;
  const issued = certificate?.state === "ISSUED" && certificate.grade !== null;
  const contract = hub?.core.run_identity?.route.contract ?? null;
  const engine = hub?.core.engine_version ?? null;
  /* F1 (FG 04-F): no hub means loading or refused — "not read", never "not published". */
  const unread: "loading" | "not-read" | null = hub === null ? (state.state === "loading" ? "loading" : "not-read") : null;
  /* A failed read of the sealed lane makes the lane's claim fields unknown, not unpublished. */
  const laneReadFailed = useContext(LaneReadFailedContext);
  const absentUnread = unread ?? (laneReadFailed ? "not-read" : null);
  const contractServed = contract !== null && isAvailable(contract.availability) && contract.value !== null;
  /* The claim fields this lane never publishes, named once instead of one "not published" cell each. */
  const absentFields: string[] = retained
    ? []
    : [...UNPUBLISHED_CLAIM_FIELDS, "runtime authority", ...(contractServed ? [] : ["execution contract"])].map((name) => humanise(name));

  return (
    <div
      className="flex flex-col items-stretch rounded-[6px] border md:flex-row"
      data-claim-passport={claim?.state ?? state.state}
      style={{ borderColor: "var(--line)", background: "var(--paper-raised)", boxShadow: "var(--shadow-e1)" }}
    >
      <div className="flex min-w-0 flex-1 flex-wrap gap-x-6 gap-y-2 px-3.5 py-2.5">
        <PassportField name="stage 5 claim">
          {claim === null ? (
            <span className="mono text-[10px] italic" style={{ color: "var(--ink-faint)" }} data-claim-pending>
              {state.state === "loading" ? "reading…" : "not read"}
            </span>
          ) : claim.state === "ISSUED" && claim.text !== null ? (
            <button
              type="button"
              className="mono text-left text-[12px]"
              style={{ color: "var(--ink)" }}
              data-claim-text
              aria-label="Stage 5 claim — jump to source"
              onClick={() => onJump("claim")}
            >
              {claim.text}
            </button>
          ) : claim.state === "NOT_ISSUED" ? (
            <button
              type="button"
              className="mono text-left text-[12px]"
              style={{ color: "var(--ink)" }}
              data-claim-not-issued
              aria-label={`claim not issued${claim.text !== null ? `. ${claim.text}` : ""} — jump to source`}
              title={claim.text ?? undefined}
              onClick={() => onJump("claim")}
            >
              {humanise(claim.state)}
            </button>
          ) : claim.state === "FORECAST" && claim.text !== null ? (
            <span className="italic" data-claim-forecast style={{ color: "var(--accent-2)" }}>
              {claim.text} — forecast, not the issued claim
            </span>
          ) : (
            <Withheld
              /* A claim in state NOT_PUBLISHED is withheld even if an older
                 responder marks the block itself AVAILABLE. */
              availability={
                isAvailable(claim.availability)
                  ? { state: "NOT_PUBLISHED", reason_code: claim.availability.reason_code }
                  : claim.availability
              }
            />
          )}
        </PassportField>

        {retained ? <RetainedClaimFields claim={retained} onJump={onJump} /> : null}

        {retained ? null : contract !== null && isAvailable(contract.availability) && contract.value !== null ? (
          <PassportField name="execution_contract">
            <button
              type="button"
              className="mono text-[12px]"
              style={{ color: "var(--ink)" }}
              onClick={() => onJump("execute")}
              aria-label={`execution_contract ${contract.value} — jump to source`}
              title="the numeric contract every metric on this run was produced under"
            >
              {contract.value}
            </button>
          </PassportField>
        ) : null}

        <PassportField name="certification">
          {issued && certificate ? (
            <button
              type="button"
              data-certificate={certificate.grade}
              title={CERT_TOOLTIP}
              aria-label={`certificate ${certificate.grade} — jump to source`}
              onClick={() => onJump("claim")}
              className="mono inline-flex items-center gap-1.5 text-[12px]"
              style={{ color: "var(--ink)" }}
            >
              <span
                className="inline-flex items-center rounded-[3px] border px-2 text-[13px] font-bold"
                style={{ color: "var(--accent-2)", borderColor: "var(--accent-2)", background: "var(--accent-2-soft)" }}
              >
                {certificate.grade}
              </span>
              <span className="text-[10px] underline" style={{ color: "var(--accent)" }}>
                open Stage 5 ↗
              </span>
            </button>
          ) : certificate?.state === "NOT_ISSUED" ? (
            <span data-certificate-state="NOT_ISSUED" title={certificate.reason_code ?? undefined}>
              {humanise(certificate.state)}
            </span>
          ) : certificate === null && unread !== null ? (
            <span data-certificate-state="NOT_READ">
              <NotRead phase={unread} />
            </span>
          ) : (
            <span data-certificate-state="NOT_PUBLISHED">
              <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: certificate?.reason_code ?? null }} />
            </span>
          )}
        </PassportField>

        {/* Fewer words: the claim fields the source did not publish are one count; the names ride in the tooltip. */}
        {absentFields.length > 0 ? (
          <span
            className="mono self-end text-[10.5px]"
            style={{ color: "var(--ink-faint)" }}
            data-claim-absent={absentFields.length}
            data-withheld={absentUnread !== null ? "NOT_READ" : "NOT_PUBLISHED"}
            tabIndex={0}
            title={`${absentFields.join(", ")} — ${absentUnread !== null ? "the Evidence Hub was not read" : "not published by the Evidence Hub for this run"}`}
            aria-label={`${absentFields.length} claim fields ${absentUnread !== null ? "not read" : "not published"}: ${absentFields.join(", ")}`}
          >
            {absentFields.length} {absentUnread !== null ? (absentUnread === "loading" ? "reading…" : "not read") : "not published"}
          </span>
        ) : null}
      </div>

      {/* The engine, registry and readiness are one tooltip on one word (fewer words). */}
      {hub ? (
        <div
          className="flex items-center border-t px-3.5 py-2.5 md:border-l md:border-t-0"
          style={{ borderColor: "var(--line-soft)" }}
          data-passport-note
        >
          <span
            className="mono text-[10.5px]"
            style={{ color: "var(--ink-faint)" }}
            tabIndex={0}
            data-readiness={laneReadiness ?? hub.readiness}
            data-readiness-lane={laneReadiness !== null ? "retained" : undefined}
            data-registry={laneReadiness !== null ? "research.current-source-evidence.v1" : hub.metric_registry_version}
            data-engine-note={engine ?? undefined}
            title={[
              `issued by ${engine !== null ? `quantbt-engine ${engine}` : "the engine"}`,
              laneReadiness !== null ? "research.current-source-evidence.v1" : hub.metric_registry_version,
              laneReadiness === null && hub.oos_performance ? hub.oos_performance.registry_version : null,
              laneReadiness !== null ? "retained seal, from the run's progress read" : "readiness of the evidence projection",
            ]
              .filter((part) => part !== null)
              .join(" · ")}
            aria-label={`${laneReadiness !== null ? "retained seal" : "readiness"} ${humanise(laneReadiness ?? hub.readiness)}`}
          >
            {humanise(laneReadiness ?? hub.readiness)}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------- run header */

/**
 * The HiFi identity line, one row: `run {id}` · status · mode · binding ·
 * dataset chip · route, and the engine with the created instant on the right.
 * Strings are printed exactly as the Hub sends them (FE-S04-11). The secondary
 * facts (route contract, config digest, seed, input scope, revision) live in
 * the dataset panel the chip opens — the HiFi strip has one row.
 */
function RunHeader({
  runId,
  hub,
  onToggleDataset,
  datasetOpen,
  datasetTrigger,
  datasetPanelId,
}: {
  runId: string;
  hub: EvidenceHub | null;
  onToggleDataset: () => void;
  datasetOpen: boolean;
  datasetTrigger: React.Ref<HTMLButtonElement>;
  datasetPanelId: string;
}) {
  const core = hub?.core ?? null;
  const identity = core?.run_identity;
  const status = statusWord(hub);

  return (
    <header
      className="mono flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[3px] border px-3 py-1.5 text-[11px]"
      data-run-header={runId}
      style={{ borderColor: "var(--line-soft)", background: "var(--paper-sunken)", color: "var(--ink-faint)" }}
    >
      <h1 className="m-0 text-[11px] font-normal">
        <span className="sr-only">Evidence flow · </span>
        run{" "}
        <span style={{ color: "var(--ink)" }} data-run-id>
          <ShortId id={hub?.run_id ?? runId} label="run" />
        </span>
      </h1>

      {/*
        * `run_identity` is additive and optional while the responder rolls
        * out. An older responder that does not send it leaves the header
        * thinner — the shell stays, and nothing is invented to fill it.
        */}
      {status !== null ? (
        <span
          className="inline-flex items-center rounded-full px-2 py-px text-[11px] font-semibold"
          style={statusTone(status.word)}
          data-run-status={status.word}
          data-durable-status={status.durable ?? undefined}
          title={
            status.vocabulary !== null
              ? `durable ${status.durable ?? "not published"} · ${status.vocabulary}`
              : `durable ${status.durable ?? "not published"}`
          }
        >
          {runStatusWord(status.word)}
        </span>
      ) : identity ? (
        <Withheld availability={identity.status.availability} what="status" />
      ) : null}

      {identity ? (
        <>

          {isAvailable(identity.mode.availability) && identity.mode.value !== null ? (
            <Pill
              data-mode={identity.mode.value}
              title={`${identity.mode.value}${isAvailable(identity.schedule.availability) && identity.schedule.value !== null ? ` · ${identity.schedule.value}` : ""}`}
            >
              {humanise(identity.mode.value)}
              {isAvailable(identity.schedule.availability) && identity.schedule.value !== null
                ? ` · ${humanise(identity.schedule.value)}`
                : ""}
            </Pill>
          ) : null}

          {isAvailable(identity.binding.availability) && identity.binding.alpha_name !== null ? (
            <Pill
              data-binding={identity.binding.alpha_version_id ?? ""}
              title={`${identity.binding.alpha_id ?? ""} · ${identity.binding.alpha_version_id ?? ""}`}
            >
              {identity.binding.alpha_name}
            </Pill>
          ) : (
            <Withheld availability={identity.binding.availability} what="binding" />
          )}
          {isAvailable(identity.binding.availability) && identity.binding.alpha_id ? (
            <LineageLink
              to={lineageHref(identity.binding.alpha_id, { av: identity.binding.alpha_version_id })}
              className="mono text-[10.5px]"
              action="open-lineage"
            >
              attempt lineage →
            </LineageLink>
          ) : null}
        </>
      ) : null}

      {/* S12-P29 R2: the run the Hub answered, never the address's id; a run the Hub has not answered draws nothing. */}
      {hub ? (
        <LineageLink
          to={aiNativeEntryPath("ai_native_start", { run: hub.run_id, from: "evidence_hub", fromRef: hub.run_id })}
          className="no-print mono text-[10.5px]"
          action="discuss-run"
          title={ENTRY_LINK_TITLES.discuss_run}
        >
          Discuss this run →
        </LineageLink>
      ) : null}

      {core ? (
        <button
          ref={datasetTrigger}
          type="button"
          data-action="dataset-panel"
          aria-expanded={datasetOpen}
          aria-controls={datasetPanelId}
          onClick={onToggleDataset}
          title="dataset identity — digests pinned at submit"
          className="mono whitespace-nowrap rounded-full border px-2 py-px text-[11px]"
          style={{
            color: datasetOpen ? "var(--accent)" : "var(--ink-soft)",
            borderColor: datasetOpen ? "var(--accent)" : "var(--line)",
            background: datasetOpen ? "var(--accent-soft)" : "var(--paper-raised)",
          }}
        >
          <span data-instrument>
            {core.data.symbol ?? "symbol —"} · {core.data.timeframe ?? "timeframe —"}
          </span>{" "}
          · {core.data.dataset_id ?? "dataset"} {datasetOpen ? "▴" : "▾"}
        </button>
      ) : null}

      {core ? (
        <span
          className="ml-auto flex flex-wrap items-center gap-x-1.5"
          data-run-meta
          data-engine={core.engine_version ?? undefined}
          data-adapter={core.source_adapter_id ?? undefined}
          data-route={identity && isAvailable(identity.route.id.availability) ? (identity.route.id.value ?? undefined) : undefined}
          tabIndex={0}
          title={[
            core.engine_version !== null ? `engine quantbt-engine ${core.engine_version}` : null,
            core.source_adapter_id,
            identity && isAvailable(identity.route.id.availability) && identity.route.id.value !== null ? `route ${identity.route.id.value}` : null,
            identity && isAvailable(identity.created_at_utc_ms.availability) && identity.created_at_utc_ms.value !== null
              ? new Date(identity.created_at_utc_ms.value).toISOString()
              : null,
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        >
          {identity && isAvailable(identity.created_at_utc_ms.availability) && identity.created_at_utc_ms.value !== null ? (
            <span data-created>created {utcZ(identity.created_at_utc_ms.value)}</span>
          ) : core.engine_version === null ? (
            <Withheld availability={hub!.availability} what="engine" />
          ) : (
            <span>engine {core.engine_version}</span>
          )}
        </span>
      ) : null}
    </header>
  );
}

/* ---------------------------------------------------------- dataset panel */

/** A digest the width of a phone: shortened, whole in the title, copyable. */
function DigestValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const short = shortDigest(value, 16);
  const prefix = value.startsWith("sha256:") ? "sha256:" : "";
  return (
    <span className="inline-flex min-w-0 items-baseline gap-1.5" data-digest={value}>
      <span className="truncate" title={value} data-drawer-value>
        {prefix}
        {short}
        {short !== null && short.length < value.length - prefix.length ? "…" : ""}
      </span>
      <button
        type="button"
        className="mono text-[9.5px]"
        style={{ color: copied ? "var(--good)" : "var(--accent)" }}
        aria-label={`copy ${value}`}
        data-action="copy-digest"
        onClick={() => {
          void navigator.clipboard?.writeText(value).catch(() => undefined);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "✓ copied" : "copy"}
      </button>
    </span>
  );
}

/** One row of the panel's grid: label, then the Hub's value or its absence. */
function PanelRow({
  label,
  value,
  availability,
  digest = false,
  title,
}: {
  label: string;
  value: string | null;
  availability?: Availability;
  digest?: boolean;
  title?: string;
}) {
  const shown = value !== null && (availability === undefined || isAvailable(availability));
  return (
    <>
      <dt style={{ color: "var(--ink-faint)" }}>
        {label}
      </dt>
      <dd className="min-w-0" data-drawer-row={label}>
        {shown ? (
          digest ? (
            <DigestValue value={value as string} />
          ) : (
            <span data-header-value={label} data-drawer-value title={title}>
              {value}
            </span>
          )
        ) : (
          <span data-header-fact={label}>
            <Withheld availability={availability ?? { state: "NOT_PUBLISHED", reason_code: null }} />
          </span>
        )}
      </dd>
    </>
  );
}

/**
 * F1 (FG 04-F, line :915): the dataset drawer used to print "not published" for coverage with a
 * sentence that the contract carries none. The Hub now serves `dataset_coverage`, so a served
 * fact is shown as the server sent it (nothing is drawn as a bar: no ratio is computed here) and
 * an absence keeps the code the server gave it — or says that none came.
 */
function CoverageFacts({ coverage }: { coverage: EvidenceHub["core"]["dataset_coverage"] }) {
  if (coverage === undefined) {
    return (
      <span className="text-[10px] leading-[1.5]" data-coverage="UNSENT">
        <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what="dataset coverage" />
      </span>
    );
  }
  if (!isAvailable(coverage.availability)) {
    return (
      <span className="text-[10px] leading-[1.5]" data-coverage={coverage.availability.state}>
        <Withheld availability={coverage.availability} what="dataset coverage" />
      </span>
    );
  }
  const count = (value: number | null, what: string) =>
    value === null ? (
      <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what={what} />
    ) : (
      <span data-exact={String(value)}>{formatMetric(value, "count")}</span>
    );
  return (
    <span className="mono flex flex-col gap-px text-[10.5px] leading-[1.5]" style={{ color: "var(--ink)" }} data-coverage="AVAILABLE">
      <span data-coverage-fact="range">
        {coverage.range !== null ? (
          `${utcZ(coverage.range.start_utc_ms)} → ${utcZ(coverage.range.end_exclusive_utc_ms)}`
        ) : (
          <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what="range" />
        )}
        {coverage.range_scope !== null ? ` · ${coverage.range_scope.toLowerCase().replace(/_/g, " ")}` : ""}
      </span>
      <span data-coverage-fact="rows">rows {count(coverage.rows, "rows")}</span>
      <span data-coverage-fact="gaps">gaps {count(coverage.gaps, "gaps")}</span>
      <span data-coverage-fact="missing_bar_count">missing bars {count(coverage.missing_bar_count, "missing bars")}</span>
      <span data-coverage-fact="columns">columns {coverage.columns.length > 0 ? coverage.columns.join(" · ") : "none listed"}</span>
    </span>
  );
}

/**
 * The dataset identity, inline under the header as the HiFi opens it (DQ-02;
 * spec 04 §2.3 drew a right drawer). The run's other pinned facts sit in the
 * same grid. Escape closes it and hands focus back to the chip (FE-S04-07).
 */
function DatasetPanel({ hub, id, onClose }: { hub: EvidenceHub; id: string; onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const core = hub.core;
  const identity = core.run_identity;
  return (
    <section
      id={id}
      aria-label="dataset identity"
      data-dataset-panel="dataset"
      className="flex flex-col gap-2 rounded-[6px] border px-4 py-3"
      style={{ borderColor: "var(--accent)", background: "var(--paper-raised)", boxShadow: "var(--shadow-e2)" }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          className="text-[10px] font-semibold uppercase tracking-[.07em]"
          style={{ color: "var(--accent)", fontFamily: "var(--font-body)" }}
        >
          dataset identity — {core.data.dataset_id ?? "dataset"}
        </h2>
        <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }} data-drawer-footer>
          {DRAWER_FOOTER}
        </span>
      </div>
      <div className="flex flex-wrap gap-[18px]">
        <dl
          className="mono grid min-w-0 flex-[1.1] basis-[320px] gap-x-3.5 gap-y-0.5 text-[10.5px]"
          style={{ gridTemplateColumns: "auto minmax(0, 1fr)", color: "var(--ink)" }}
        >
          <PanelRow label="dataset" value={core.data.dataset_id} />
          <PanelRow label="symbol" value={core.data.symbol} />
          <PanelRow label="timeframe" value={core.data.timeframe} />
          <PanelRow
            label="OOS observations"
            value={core.data.oos_observation_count === null ? null : formatMetric(core.data.oos_observation_count, "count")}
          />
          <PanelRow label="dataset binding digest" value={core.dataset_binding_digest} digest />
          <PanelRow label="manifest digest" value={core.manifest_digest} digest />
          <PanelRow label="requested spec digest" value={core.requested_spec_digest} digest />
          <PanelRow label="effective spec digest" value={core.effective_spec_digest} digest />
          <PanelRow label="source transform digest" value={core.source_transform_digest} digest />
          {identity ? (
            <>
              {/*
                * A selected route id is not a route contract. The contract is
                * published as absent, and printing the id under that label would
                * upgrade a choice into an assertion about what the route enforces.
                */}
              <PanelRow label="route" value={identity.route.id.value} availability={identity.route.id.availability} />
              <PanelRow
                label="route contract"
                value={identity.route.contract.value}
                availability={identity.route.contract.availability}
              />
              <PanelRow
                label="config digest"
                value={identity.config_digest.value}
                availability={identity.config_digest.availability}
                digest
              />
              {/* `seed` null with NOT_APPLICABLE is a real selected null. */}
              <PanelRow
                label="seed"
                value={identity.seed.value === null ? null : String(identity.seed.value)}
                availability={identity.seed.availability}
              />
            </>
          ) : null}
          <PanelRow label="input scope" value={core.input_scope} />
          {/*
            * The revision is the run's identity on this screen, so it is shown
            * (shortened, whole in the title). It is never parsed, and nothing
            * the browser sends carries it.
            */}
          <PanelRow label="revision" value={hub.revision} availability={hub.revision === null ? hub.availability : undefined} digest />
          <PanelRow label="as of" value={utcZ(hub.as_of_utc_ms)} title={new Date(hub.as_of_utc_ms).toISOString()} />
        </dl>
        {/*
          * The hi-fi's coverage bar and gap scan read a dataset manifest this
          * screen does not receive. The panel keeps its place and says so
          * rather than drawing a coverage bar out of nothing.
          */}
        <div className="flex min-w-0 flex-1 basis-[300px] flex-col gap-1" data-gap="dataset-coverage">
          <span className="text-[9.5px] uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
            coverage · gap scan · vendor
          </span>
          {/* F1: an empty track beside served coverage reads as "0 covered"; it is drawn only while there is nothing to show. */}
          {core.dataset_coverage !== undefined && isAvailable(core.dataset_coverage.availability) ? null : (
            <div
              className="h-4 rounded-full border"
              style={{ background: "var(--paper-sunken)", borderColor: "var(--line-soft)" }}
              aria-hidden="true"
            />
          )}
          <CoverageFacts coverage={core.dataset_coverage} />
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------ tabs + cursor, one card */

/** The summary tab's counts, for its tooltip only. */
function summaryCounts(hub: EvidenceHub | null, summary: string | null): string | undefined {
  if (hub === null) return undefined;
  if (summary !== null) return summary;
  const all = [...hub.metrics, ...(hub.oos_performance?.metrics ?? [])];
  const shown = all.filter((metric) => isAvailable(metric.availability)).length;
  return `${shown} of ${all.length} metrics · ${hub.series.length} series`;
}

/** One word per stage tab (fewer words): the stage's state. Summary, Atlas and an unissued claim print nothing. */
function tabSub(stage: EvidenceStage, hub: EvidenceHub | null): string {
  if (hub === null || stage === "summary" || stage === "atlas") return "";
  if (stage === "claim") {
    const certificate = hub.claim.methodology_certificate;
    return certificate.state === "ISSUED" && certificate.grade !== null ? `cert ${certificate.grade}` : "";
  }
  const row = hub.stages.find((entry) => entry.key === STAGE_KEY[stage]);
  return row ? stageChip(row.state, hubPhase(hub)).word : "";
}

const DOT_TONE = {
  good: { color: "var(--good)" },
  accent: { color: "var(--accent)" },
  quiet: { color: "var(--ink-faint)" },
  bad: { color: "var(--bad)" },
  warn: { color: "var(--warn)" },
} as const;

/** The state a stage row publishes, as a colour. Read from the row; no state is derived here. */
function StageDot({ stage, hub }: { stage: EvidenceStage; hub: EvidenceHub | null }) {
  if (hub === null || !(stage in STAGE_KEY)) return null;
  const row = hub.stages.find((entry) => entry.key === STAGE_KEY[stage as PreviewStage]);
  if (!row) return null;
  const chip = stageChip(row.state, hubPhase(hub));
  const tone = DOT_TONE[chip.tone];
  return (
    <span
      aria-hidden="true"
      data-stage-dot={chip.word}
      className="inline-block h-[6px] w-[6px] flex-none rounded-full"
      style={{ background: tone.color }}
    />
  );
}

function StageTabs({
  cursor,
  hub,
  onStage,
  rowRef,
  summary = null,
  stages = EVIDENCE_STAGES,
}: {
  cursor: EvidenceCursor;
  hub: EvidenceHub | null;
  onStage: (stage: EvidenceStage) => void;
  rowRef?: React.Ref<HTMLDivElement>;
  /** W4B: a run with nothing sealed shows only the stages that ran. */
  stages?: readonly EvidenceStage[];
  /** W3b: the Summary tab's count on a retained run (tiles and series of the lane). */
  summary?: string | null;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  /* W3b phone: the strip scrolls sideways; bring the open tab into view (the strip only, never the page). */
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function" || !window.matchMedia("(max-width: 720px)").matches) return;
    const tab = refs.current[cursor.stage];
    const strip = tab?.closest<HTMLElement>("[data-stage-tabs]");
    if (!tab || !strip) return;
    strip.scrollLeft = Math.max(0, tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2);
  }, [cursor.stage]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const index = stages.indexOf(cursor.stage);
    const last = stages.length - 1;
    const next =
      event.key === "ArrowRight"
        ? Math.min(index + 1, last)
        : event.key === "ArrowLeft"
          ? Math.max(index - 1, 0)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    const stage = stages[next];
    onStage(stage);
    refs.current[stage]?.focus();
  };

  return (
    <div ref={rowRef} className="flex items-stretch overflow-x-auto" data-stage-tabs>
      <div role="tablist" aria-label="Evidence stages" className="flex items-stretch" onKeyDown={onKeyDown}>
        {stages.map((stage) => {
          const selected = cursor.stage === stage;
          const { num, name } = STAGE_TAB[stage];
          const sub = tabSub(stage, hub);
          return (
            <button
              key={stage}
              ref={(node) => {
                refs.current[stage] = node;
              }}
              role="tab"
              type="button"
              id={`ef-tab-${stage}`}
              aria-selected={selected}
              aria-controls={`ef-panel-${stage}`}
              tabIndex={selected ? 0 : -1}
              data-tab={stage}
              title={stage === "summary" ? summaryCounts(hub, summary) : undefined}
              onClick={() => onStage(stage)}
              className="flex flex-none flex-col items-start gap-0.5 border-r px-3.5 py-2 text-left"
              style={{
                borderRightColor: "var(--line-soft)",
                borderBottom: `2px solid ${selected ? "var(--accent)" : "transparent"}`,
                background: selected ? "var(--accent-soft)" : "transparent",
                color: "var(--ink)",
              }}
            >
              <span className="flex items-baseline gap-1.5">
                <span className="mono text-[10px]" style={{ color: selected ? "var(--accent)" : "var(--ink-faint)" }}>
                  {num}
                </span>
                <span className="text-[12px] font-medium uppercase tracking-[.05em]">{name}</span>
              </span>
              {sub !== "" ? (
                <span className="mono flex items-center gap-1 whitespace-nowrap text-[9.5px]" style={{ color: "var(--ink-faint)" }} data-tab-sub>
                  {/* F2b: the stage's state as a dot, so the row reads at a glance; the word stays beside it. */}
                  <StageDot stage={stage} hub={hub} />
                  {sub}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CursorPill({ children, ...rest }: { children: ReactNode } & Record<string, unknown>) {
  return (
    <span
      className="mono inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-px text-[11px]"
      style={{ borderColor: "var(--line)", background: "var(--paper-raised)", color: "var(--ink-soft)" }}
      {...rest}
    >
      {children}
    </span>
  );
}

/** The HiFi's fold id: `fold_03` for fold 3 (spec 04 §3 folds are 1-based). */
export function foldId(fold: number): string {
  return `fold_${String(fold).padStart(2, "0")}`;
}

/** A cursor pill the Hub does not carry: unread while a read is outstanding, a screen note once none is. */
function CursorGap({ id, unread, lanePending }: { id: string; unread: "loading" | "not-read" | null; lanePending: boolean }) {
  if (unread !== null) return <NotRead phase={unread} />;
  if (lanePending) return <NotRead phase="loading" />;
  return <FeLocalAbsent id={id} />;
}

function CursorBar({
  runId,
  cursor,
  folds,
  onFold,
  onReset,
  handoff = null,
  atHandoff = false,
  laneSelection = null,
  unread = null,
  lanePending = false,
}: {
  runId: string;
  cursor: EvidenceCursor;
  /** W5 §3.3: the run's hand-off cursor (θ*) — the reset target and its tooltip. Null when the run published none. */
  handoff?: HandoffTarget | null;
  /** True when the cursor already is the reset target (the button is then inert). */
  atHandoff?: boolean;
  /** F1 (FG 04-F): why there is no hub in hand — still loading, or refused. Null when it was read. */
  unread?: "loading" | "not-read" | null;
  /**
   * F1: the Hub is in hand but the retained lane's own reads (passport, run identity) have not answered.
   * The lane may yet supply the trial / params / seq the Hub cannot, so "not served" is not yet true.
   */
  lanePending?: boolean;
  folds: FoldNavigation | undefined;
  onFold: (fold: number) => void;
  onReset: () => void;
  /**
   * W3b: on a retained run with a GLOBAL schedule every fold froze the same
   * selection (P11 progress fold selection). An empty cursor shows it, marked
   * as the global selection rather than a cursor the reader chose.
   */
  laneSelection?: { trial: number | null; sourceId?: number | string | null; paramsDigest: string | null } | null;
}) {
  const [copied, setCopied] = useState(false);
  /* W3b mobile: the bar is one summary line until the reader opens it (the CSS only reads this at <=720px). */
  const [expanded, setExpanded] = useState(false);
  /*
   * The step buttons and the dropdown are bound to the folds P11 actually
   * observed, and to nothing else. This is a published observed set, not the
   * source's complete fold plan: its bound says "observed" so the selector
   * cannot be read as a promise about folds nobody has seen.
   */
  const published = folds !== undefined && isAvailable(folds.availability) ? folds.observed_folds : [];
  const count = folds?.published_fold_count ?? published.length;
  const index = published.indexOf(cursor.fold);
  const atFirst = published.length === 0 || index <= 0;
  const atLast = published.length === 0 || index === published.length - 1 || index === -1;
  const step = (delta: number) => {
    if (index === -1) return;
    const next = published[index + delta];
    if (next !== undefined) onFold(next);
  };
  const reason =
    unread !== null
      ? unread === "loading"
        ? "the Evidence Hub is still being read"
        : "the Evidence Hub was not read"
      : unavailableReason(folds?.availability ?? { state: "NOT_PUBLISHED", reason_code: null });
  /* The bound is read aloud always, and shown only when it says something the
     dropdown does not: an unpublished set, or a fold outside it. */
  const anomalous = published.length === 0 || index === -1;

  const copyLink = useCallback(() => {
    const href = `${window.location.origin}${window.location.pathname}${serializeCursor(cursor)}`;
    void navigator.clipboard?.writeText(href).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }, [cursor]);

  const pending = unread !== null || lanePending;
  const trialServed = cursor.trial !== null || laneSelection?.trial != null;
  const paramsServed = cursor.params !== null || laneSelection?.paramsDigest != null;
  const seqServed = cursor.seq !== null;
  const compact = !pending && !trialServed && !paramsServed && !seqServed;
  const evidenceWindow = cursor.window ?? DEFAULT_WINDOW;
  const windowWord = evidenceWindow === "oos" ? "OOS" : evidenceWindow === "is" ? "IS" : "Holdout";
  const stepStyle = (disabled: boolean) => ({
    color: disabled ? "var(--viz-legend-inactive)" : "var(--ink-soft)",
    cursor: disabled ? "default" : "pointer",
  });

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 border-t px-3.5 py-[7px]"
      data-cursor-bar
      data-collapsed={expanded ? "false" : "true"}
      style={{ borderColor: "var(--line-soft)", background: "var(--paper-sunken)", borderRadius: "0 0 6px 6px" }}
    >
      {/* Phone only (hidden by CSS above 720px): one line of the served cursor, and the way to open the rest. */}
      <button
        type="button"
        data-cursor-toggle
        aria-expanded={expanded}
        title={expanded ? "hide the cursor controls" : "show the cursor controls"}
        onClick={() => setExpanded((open) => !open)}
        className="mono w-full items-center justify-between gap-2 text-left text-[11px]"
        style={{ color: "var(--ink-soft)" }}
      >
        <span data-cursor-summary>
          {[
            `fold ${cursor.fold}`,
            cursor.trial !== null
              ? trialLabel({ ordinal: cursor.trial })
              : laneSelection?.trial != null
                ? trialLabel({ ordinal: laneSelection.trial, sourceId: laneSelection.sourceId })
                : null,
            `window ${evidenceWindow === "oos" ? "OOS" : evidenceWindow === "is" ? "IS" : "Holdout"}`,
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        </span>
        <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
      </button>
      <span className="text-[10px] font-medium uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
        evidence cursor
      </span>

      <span
        className="mono inline-flex items-center gap-[3px] whitespace-nowrap rounded-full border py-px pl-2 pr-1 text-[11px]"
        style={{ borderColor: "var(--line)", background: "var(--paper-raised)", color: "var(--ink-soft)" }}
        data-cursor-fold-pill
      >
        <span data-cursor-fold>fold</span>
        <button
          type="button"
          aria-label="previous fold"
          data-action="fold-previous"
          disabled={atFirst}
          title={published.length === 0 ? reason : atFirst ? "this is the first observed fold" : "previous fold"}
          onClick={() => step(-1)}
          className="mono px-[3px] text-[11px]"
          style={stepStyle(atFirst)}
        >
          ‹
        </button>
        {/* The HiFi dropdown, holding exactly the observed members. */}
        <select
          className="mono max-w-[150px] bg-transparent text-[11px]"
          style={{ color: "var(--ink)" }}
          data-fold-select
          aria-label="observed fold"
          aria-describedby="ef-fold-bound"
          title={published.length === 0 ? reason : `${count} observed folds`}
          disabled={published.length === 0}
          value={index === -1 ? "" : String(cursor.fold)}
          onChange={(event) => onFold(Number(event.target.value))}
        >
          {index === -1 ? <option value="" title={foldId(cursor.fold)}>{foldShort(foldId(cursor.fold))}</option> : null}
          {published.map((fold) => (
            <option key={fold} value={String(fold)} title={foldId(fold)}>
              {foldShort(foldId(fold))}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="next fold"
          data-action="fold-next"
          disabled={atLast}
          title={published.length === 0 ? reason : atLast ? "this is the last observed fold" : "next fold"}
          onClick={() => step(1)}
          className="mono px-[3px] text-[11px]"
          style={stepStyle(atLast)}
        >
          ›
        </button>
      </span>
      <span
        id="ef-fold-bound"
        className={anomalous ? "mono text-[9.5px]" : "sr-only"}
        style={{ color: "var(--ink-faint)" }}
        data-fold-bound
      >
        {published.length > 0 ? (
          <>
            of {count} observed
            {index === -1 ? ` — fold ${cursor.fold} is not in the observed set` : ""}
          </>
        ) : (
          <>
            of{" "}
            {unread !== null ? (
              <NotRead phase={unread} what="observed folds" />
            ) : (
              <Withheld availability={folds?.availability ?? { state: "NOT_PUBLISHED", reason_code: null }} what="observed folds" />
            )}
          </>
        )}
      </span>

      {/* Fewer words: a key the lane does not serve is not a chip. While a read is outstanding the unserved chip says "reading". */}
      {trialServed ? (
        <CursorPill data-cursor-trial>
          {cursor.trial !== null ? (
            <span style={{ color: "var(--ink)" }} title={trialTitle}>
              {trialLabel({ ordinal: cursor.trial })}
            </span>
          ) : (
            <span style={{ color: "var(--ink)" }} data-cursor-lane="global" title={`Global selection every fold froze. ${trialTitle}`}>
              {trialLabel({ ordinal: laneSelection?.trial, sourceId: laneSelection?.sourceId })} · global
            </span>
          )}
        </CursorPill>
      ) : pending ? (
        <CursorPill data-cursor-trial>
          trial <CursorGap id="hub-lane-has-no-trial-cursor" unread={unread} lanePending={lanePending} />
        </CursorPill>
      ) : null}
      {paramsServed ? (
        <CursorPill data-cursor-params>
          params{" "}
          {cursor.params !== null ? (
            <span style={{ color: "var(--ink)" }}>{cursor.params}</span>
          ) : (
            <span style={{ color: "var(--ink)" }} data-cursor-lane="global" title={laneSelection?.paramsDigest ?? undefined}>
              {shortDigest(laneSelection?.paramsDigest)}
            </span>
          )}
        </CursorPill>
      ) : pending ? (
        <CursorPill data-cursor-params>
          params <CursorGap id="hub-lane-has-no-params-digest" unread={unread} lanePending={lanePending} />
        </CursorPill>
      ) : null}
      {seqServed ? (
        <CursorPill data-cursor-seq>
          seq <span style={{ color: "var(--ink)" }}>{cursor.seq}</span>
        </CursorPill>
      ) : null}

      {/* The window the URL names (`?window=`), else the Hub's own, OOS. When trial, params and seq are all unserved
          the whole cursor is this one muted line, and the three keys ride in its tooltip. */}
      {compact ? (
        <CursorPill
          data-cursor-window
          data-cursor-compact
          title="trial, params and seq are not served for this lane. The evidence window is written to #window= in the link."
        >
          <span style={{ color: "var(--ink-faint)" }}>
            cursor: fold {cursor.fold} · window {windowWord}
          </span>
        </CursorPill>
      ) : (
        <CursorPill data-cursor-window title="the evidence window — part of the link">
          window <span style={{ color: "var(--ink)" }}>{windowWord}</span>
        </CursorPill>
      )}

      {/* F2b: the way OUT to every full stage screen. Each keeps the run, fold, trial and window. */}
      <nav className="ml-1 flex flex-wrap items-center gap-x-1.5 text-[10px]" style={{ color: "var(--ink-faint)" }} data-deep-dives aria-label="related screens">
        <Link to={reportHref(runId, { cursor })} data-nav-stage="report" title="Run report" style={{ color: "var(--accent)" }}>
          report
        </Link>
        <Link to={rcHref(runId, { cursor })} title="Release candidate — promotion" style={{ color: "var(--accent)" }}>
          promotion
        </Link>
        <Link to="/research/quantbt/runs" title="Run Library" data-nav-stage="library" style={{ color: "var(--accent)" }}>
          runs
        </Link>
      </nav>

      <span className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          data-action="reset-cursor"
          onClick={atHandoff ? undefined : onReset}
          aria-disabled={atHandoff || undefined}
          title={handoff !== null ? `fold ${handoff.fold} · trial ${handoff.trial}` : "fold 1"}
          className="mono rounded-[6px] border px-2.5 py-px text-[10px]"
          style={{
            color: atHandoff ? "var(--viz-legend-inactive)" : "var(--accent)",
            borderColor: "var(--line)",
            background: "var(--paper-raised)",
            cursor: atHandoff ? "default" : "pointer",
          }}
        >
          reset to θ*
        </button>
        <button
          type="button"
          data-action="copy-link"
          onClick={copyLink}
          className="no-print mono rounded-[6px] border px-3 py-[3px] text-[10px] uppercase tracking-[.06em]"
          style={{ color: "var(--accent)", borderColor: "var(--accent)", background: "transparent" }}
        >
          {copied ? COPY_LINK_DONE : COPY_LINK_IDLE}
        </button>
      </span>
    </div>
  );
}

/* ---------------------------------------------------------------- metrics */

/** The tone of a signed fraction, read from the sign of the server's string. */
function signTone(metric: Metric): string {
  if (metric.unit !== "FRACTION" || metric.value === null) return "var(--ink)";
  if (metric.key === "MAX_DRAWDOWN_FRACTION") return "var(--bad)";
  return metric.value.trim().startsWith("-") ? "var(--bad)" : "var(--good)";
}

/**
 * The words the HiFi tile foot uses for the Hub's enums (`oos · percent · …`).
 * A lookup, nothing more: the unit is the one the server declared. `CURRENCY`
 * reads "currency", not a currency code — the contract publishes none, and
 * printing "USD" would assert one.
 */
export const SCOPE_WORD: Record<Metric["scope"], string> = {
  OOS: "oos",
  IS_PLUS_OOS: "is + oos",
  CHILD_TAPE: "child tape",
  NOT_PUBLISHED: "scope not published",
};
export const UNIT_WORD: Record<Metric["unit"], string> = {
  CURRENCY: "currency",
  FRACTION: "percent",
  COUNT: "count",
};
export const ORIGIN_WORD: Record<Metric["origin"], string> = {
  ENGINE_DIRECT: "engine-direct",
  SOURCE_DERIVED: "source-derived",
  NOT_PUBLISHED: "origin not published",
};

/** A metric string as the tile prints it: rounded by unit, one minus sign. */
export function tileValue(metric: Metric): string | null {
  if (metric.value === null) return null;
  const shown = formatMetric(metric.value, metric.unit.toLowerCase());
  return shown === null ? null : shown.replace(/^-/, "\u2212");
}

/** A3-W2C F48: the tiles' own box, which the cited tile keeps under its focus ring. */
const TILE_BOX = { borderColor: "var(--line-soft)", background: "var(--paper-raised)" } as const;

/**
 * One metric tile (FE-S04-02, DQ-08). The rounded value is for reading; the
 * exact server string is the tile's title, its data attribute, and what the
 * clipboard receives when the value is copied.
 */
function MetricTile({ metric, note }: { metric: Metric; note?: TileNote }) {
  const shown = isAvailable(metric.availability) && metric.value !== null;
  const display = shown ? tileValue(metric) : null;
  const cited = useCitedTile("metrics", metric.key, TILE_BOX); // A3-W2C F48: the metric a finding cites
  return (
    <div
      ref={cited.ref}
      className="flex min-h-[90px] min-w-0 flex-col gap-[3px] rounded-[6px] border px-3 py-2"
      data-metric={metric.key}
      {...note?.attrs}
      title={note?.text}
      aria-label={note !== undefined ? `${metric.label}. ${note.text}` : undefined}
      style={{ borderColor: "var(--line-soft)", background: "var(--paper-raised)" }}
      {...cited.attrs}
    >
      <span className="text-[10px] font-medium uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
        {metric.label}
      </span>
      {shown && metric.value !== null ? (
        <span
          className="mono text-[22px] font-semibold leading-[28px]"
          style={{ color: signTone(metric), fontVariantNumeric: "tabular-nums" }}
          data-metric-value={metric.key}
          data-exact={metric.value}
          title={metric.value}
          onCopy={(event) => {
            event.clipboardData.setData("text/plain", metric.value as string);
            event.preventDefault();
          }}
        >
          {display ?? metric.value}
        </span>
      ) : (
        <span className="leading-[28px]">
          <Withheld availability={metric.availability} />
        </span>
      )}
      <span
        className="mono text-[9.5px]"
        style={{ color: "var(--ink-faint)" }}
        data-metric-scope={metric.scope}
        title={`${metric.scope} · ${metric.unit} · ${metric.origin} · ${metric.definition_id}`}
      >
        {SCOPE_WORD[metric.scope]} · {UNIT_WORD[metric.unit]} · {ORIGIN_WORD[metric.origin]}
      </span>
    </div>
  );
}

/* ------------------------------------------------------ OOS performance */

/**
 * RF-05 CG-P13-03 — registry v3, QuantBT's own OOS performance figures.
 *
 * The tiles follow the HiFi row (`Final Equity · Total Return · Sharpe · Max
 * Drawdown · Trades`), then the rest of registry v3 and the v2 metrics that
 * are not in the HiFi row. A value is the engine's field, named by its
 * `source_locator` in the tile foot where the HiFi prints its source file.
 */
type TileKey = Metric["key"] | PerformanceMetric["key"];
export const TILE_ORDER: TileKey[] = [
  "FINAL_EQUITY",
  "NET_RETURN_FRACTION",
  "OOS_SHARPE",
  "MAX_DRAWDOWN_FRACTION",
  "TRADE_COUNT",
  "OOS_SORTINO",
  "OOS_CAGR_FRACTION",
  "OOS_PROFIT_FACTOR",
  "OOS_LONG_HIT_RATE_FRACTION",
  "OOS_SHORT_HIT_RATE_FRACTION",
  "OOS_SHARPE_DECAY",
  "BARS_PROCESSED",
  "INITIAL_EQUITY",
  "BENCHMARK_RETURN_FRACTION",
  "FUNDING_TOTAL",
];

/** D-AN-01: the HiFi hero row is the first five tiles; the rest of the numbers live in the Behavior block. */
export const HERO_TILES = 5;

/** QuantBT's long/short hit rates count bars, not trades: never "win rate". */
const HIT_RATE_KEYS = new Set<PerformanceMetric["key"]>(["OOS_LONG_HIT_RATE_FRACTION", "OOS_SHORT_HIT_RATE_FRACTION"]);

const RATIO_2DP = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A ratio the way the HiFi prints Sharpe (`1.19`): two decimals, U+2212. */
export function formatRatio(value: string | null): string | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? RATIO_2DP.format(parsed).replace(/^-/, "\u2212") : null;
}

/**
 * A registry-v3 value as the tile prints it (DQ-08): a ratio to two
 * decimals, a fraction as a percentage with two. A hit rate is a share of
 * bars, not a change, so it carries no sign.
 */
export function performanceValue(metric: PerformanceMetric): string | null {
  if (metric.value === null) return null;
  if (metric.unit === "RATIO") return formatRatio(metric.value);
  const shown = formatMetric(metric.value, "fraction");
  if (shown === null) return null;
  return HIT_RATE_KEYS.has(metric.key) ? shown.replace(/^\+/, "") : shown.replace(/^-/, "\u2212");
}

/** The tile foot: segment · unit · the engine field it was read from. */
export function performanceFoot(metric: PerformanceMetric): string {
  const unit = HIT_RATE_KEYS.has(metric.key) ? "percent of bars" : metric.unit === "RATIO" ? "ratio" : "percent";
  const source =
    metric.source_locator ?? (metric.origin === "NOT_PUBLISHED" ? ORIGIN_WORD.NOT_PUBLISHED : "locator not published");
  return `${metric.scope.toLowerCase()} · ${unit} · ${source}`;
}

/** Everything the block says about where a v3 value came from, for the foot's title. */
function performanceProvenance(metric: PerformanceMetric, block: OosPerformance): string {
  const sample = block.return_sample;
  return [
    `${metric.scope} · ${metric.unit} · ${metric.origin} · ${metric.definition_id}`,
    `${block.registry_version}`,
    metric.source_locator !== null ? `field ${metric.source_locator}` : null,
    block.report_locator !== null ? `report ${block.report_locator}` : null,
    block.scope_locator !== null ? `scope ${block.scope_locator}` : null,
    sample !== null
      ? `sample ${sample.observation_count} ${sample.kind} returns · annualisation ${sample.annualization_periods}`
      : null,
    HIT_RATE_KEYS.has(metric.key) ? "a per-bar hit rate: the share of exposed bars that gained, not a trade win rate" : null,
  ]
    .filter((part): part is string => part !== null)
    .join("\n");
}

function PerformanceTile({ metric, block }: { metric: PerformanceMetric; block: OosPerformance }) {
  const shown = isAvailable(metric.availability) && metric.value !== null;
  const display = shown ? performanceValue(metric) : null;
  const tone =
    metric.key === "OOS_CAGR_FRACTION" && metric.value !== null
      ? metric.value.trim().startsWith("-")
        ? "var(--bad)"
        : "var(--good)"
      : "var(--ink)";
  const cited = useCitedTile("oos_performance", metric.key, TILE_BOX); // A3-W2C F48
  return (
    <div
      ref={cited.ref}
      className="flex min-h-[90px] min-w-0 flex-col gap-[3px] rounded-[6px] border px-3 py-2"
      data-metric={metric.key}
      data-registry-version={block.registry_version}
      style={{ borderColor: "var(--line-soft)", background: "var(--paper-raised)" }}
      {...cited.attrs}
    >
      <span className="text-[10px] font-medium uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
        {metric.label}
      </span>
      {shown && metric.value !== null ? (
        <span
          className="mono text-[22px] font-semibold leading-[28px]"
          style={{ color: tone, fontVariantNumeric: "tabular-nums" }}
          data-metric-value={metric.key}
          data-exact={metric.value}
          title={metric.value}
          onCopy={(event) => {
            event.clipboardData.setData("text/plain", metric.value as string);
            event.preventDefault();
          }}
        >
          {display ?? metric.value}
        </span>
      ) : (
        <span className="leading-[28px]">
          <Withheld availability={metric.availability} />
        </span>
      )}
      <span
        className="mono text-[9.5px]"
        style={{ color: "var(--ink-faint)" }}
        data-metric-scope={metric.scope}
        data-source-locator={metric.source_locator ?? undefined}
        title={performanceProvenance(metric, block)}
      >
        {/* A locator wraps at its own separators, never inside a word. */}
        {performanceFoot(metric)
          .split(/(?<=[./])/)
          .map((part, index) => (
            <span key={index}>
              {index > 0 ? <wbr /> : null}
              {part}
            </span>
          ))}
      </span>
    </div>
  );
}

/* ----------------------------------------------------------------- charts */

/** Spec 04 §28: a chart chunk that fails to load hides the chart, never the numbers. */
class ChartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="mono text-[10.5px] italic" style={{ color: "var(--role-holdout)" }} data-chart-unavailable>
        {CHART_ENGINE_UNAVAILABLE}
      </p>
    ) : (
      this.props.children
    );
  }
}

/** Keeps the chart's height while its chunk loads, so nothing below jumps (spec 04 §25). */
function ChartFrame({ height, children }: { height: number; children: ReactNode }) {
  return (
    <ChartBoundary>
      <Suspense
        fallback={
          <div
            className="mono flex items-center justify-center text-[10px] italic"
            style={{ height, color: "var(--ink-faint)", background: "var(--paper-sunken)", borderRadius: 4 }}
            data-chart-loading
          >
            drawing…
          </div>
        }
      >
        {children}
      </Suspense>
    </ChartBoundary>
  );
}

/** The sampling line a panel shows once its series has answered. */
function SamplingLine({ series }: { series: EvidenceSeries }) {
  /* F6: a series that names its derivation says what it is (months, daily bins and days) and carries
     the provenance in its tooltip; a legacy answer keeps the sampling line it always had. */
  const headline = derivedHeadline(series);
  const provenance = headline !== null ? derivationTitle(series) : null;
  return (
    <span
      className="mono ml-auto text-[9.5px]"
      style={{ color: "var(--ink-faint)" }}
      data-sampling={series.source_sample.sampling ?? "NOT_PUBLISHED"}
      data-derivation={headline !== null ? (derivationOf(series)?.grain ?? "unspecified") : undefined}
      title={provenance ?? undefined}
      aria-label={provenance !== null ? `${headline}, ${provenance.replace(/\n/g, ", ")}` : undefined}
    >
      {headline !== null ? (
        headline
      ) : (
        <>
          {formatMetric(series.source_sample.emitted_point_count, "count")} of{" "}
          {series.source_sample.source_observation_count === null
            ? "an unpublished number of"
            : formatMetric(series.source_sample.source_observation_count, "count")}{" "}
          points · {series.source_sample.sampling === null || series.source_sample.sampling === undefined ? "sampling not published" : series.source_sample.sampling === "FULL" ? "full" : "extrema kept"}
        </>
      )}
    </span>
  );
}

/**
 * What a lazy series slot shows, whatever the answer turns out to be. Shared
 * by the full panels and the two halves of the rolling figure.
 */
function useSeriesBody({
  kind,
  link,
  slot,
  onNeeded,
  emptyReason,
  absentExtra,
  children,
}: {
  kind: SeriesKind;
  link: EvidenceHub["series"][number] | undefined;
  slot: SeriesSlot | undefined;
  onNeeded: (kind: SeriesKind) => void;
  emptyReason: string;
  absentExtra?: ReactNode;
  children: (series: EvidenceSeries) => ReactNode;
}): { body: ReactNode; state: string; ready: EvidenceSeries | null } {
  /* The read starts when the panel is on screen and its link says the series
     exists — not on mount, and never for a series the Hub declared absent. */
  const available = link !== undefined && isAvailable(link.availability);
  useEffect(() => {
    if (available) onNeeded(kind);
  }, [available, kind, onNeeded]);

  const answered = slot?.state === "ready" ? slot.series : null;
  /* RF-05: a series can itself answer NOT_APPLICABLE with its reason (e.g. a
     zero-month MONTHLY_RETURNS); that is an absence, not an empty chart. */
  const withheld = answered !== null && !isAvailable(answered.availability) ? answered.availability : null;
  const ready = withheld === null ? answered : null;
  const empty = ready !== null && ready.values.length === 0;

  const body = link === undefined ? (
    <AbsenceNote availability={{ state: "NOT_PUBLISHED", reason_code: null }} what={kind} />
  ) : !available ? (
    <AbsenceNote availability={link.availability} extra={absentExtra} />
  ) : withheld !== null ? (
    <AbsenceNote availability={withheld} extra={absentExtra} />
  ) : empty ? (
    /* FE-S04-10: an answered series with no points is not a blank body. */
    <p className="text-[11px] leading-[1.5]" style={{ color: "var(--ink-soft)" }} data-series-empty>
      {emptyReason}
    </p>
  ) : ready ? (
    children(ready)
  ) : slot?.state === "refused" ? (
    <p className="text-[11px]" style={{ color: "var(--bad)" }} data-series-refusal>
      <RefusalNote refusal={slot.refusal} />
    </p>
  ) : slot?.state === "revision-mismatch" ? (
    <p className="text-[11px]" style={{ color: "var(--accent-2)" }} data-series-mismatch>
      this chart answered at a different projection revision than the summary above it, so it was
      discarded rather than drawn beside numbers it does not belong to.
    </p>
  ) : (
    <p className="mono text-[10px] italic" style={{ color: "var(--ink-faint)" }} data-series-loading>
      reading…
    </p>
  );

  const state = withheld !== null ? "absent" : empty ? "empty" : (slot?.state ?? (available ? "idle" : "absent"));
  return { body, state, ready };
}

/**
 * The frame every lazy series panel keeps, whatever the answer turns out to be.
 *
 * Two HiFi grammars: a `figure` (EChart n in gold, Newsreader title, 16px
 * padding, raised) for the charts, and a `card` (uppercase label header, 14px
 * padding, flat) for the monthly strip.
 */
function SeriesPanel({
  kind,
  title: titleProp,
  variant = "figure",
  footnote,
  footer,
  link,
  slot,
  onNeeded,
  emptyReason,
  absentExtra,
  className,
  style,
  chip,
  children,
}: {
  kind: SeriesKind;
  /** A function is asked once the series is read: a derived all-time series retitles its panel. */
  title: string | ((series: EvidenceSeries | null) => string);
  /** enrich_analysis: a panel drawn from the block shows its provenance chip in place of the sampling line. */
  chip?: ReactNode;
  variant?: "figure" | "card";
  footnote?: ReactNode;
  /** The provenance row under the chart (HiFi EChart 1). */
  footer?: (series: EvidenceSeries | null) => ReactNode;
  link: EvidenceHub["series"][number] | undefined;
  slot: SeriesSlot | undefined;
  onNeeded: (kind: SeriesKind) => void;
  /** What an answered series with no points means, in this panel's words. */
  emptyReason: string;
  /** A published fact that makes an absence concrete (e.g. the sample size). */
  absentExtra?: ReactNode;
  className?: string;
  style?: React.CSSProperties;
  children: (series: EvidenceSeries) => ReactNode;
}) {
  const { body, state, ready } = useSeriesBody({ kind, link, slot, onNeeded, emptyReason, absentExtra, children });
  const title = typeof titleProp === "function" ? titleProp(ready) : titleProp;

  if (variant === "card") {
    return (
      <section
        className={`flex min-w-0 flex-col gap-1.5 rounded-[8px] border p-3.5 ${className ?? ""}`}
        data-series-panel={kind}
        data-series-state={state}
        style={{ borderColor: "var(--line)", background: "var(--paper-raised)", ...style }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <PanelLabel>{title}</PanelLabel>
          {chip ?? (ready ? <SamplingLine series={ready} /> : null)}
        </div>
        {body}
        {footnote ? (
          <div className="text-[10px] leading-[1.5]" style={{ color: "var(--ink-faint)" }}>
            {footnote}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <figure
      className={`m-0 min-w-0 rounded-[8px] border p-4 ${ready ? "self-stretch" : "self-start"} ${className ?? ""}`}
      data-series-panel={kind}
      data-series-state={state}
      style={{ ...PANEL_STYLE, ...style }}
    >
      <figcaption className="mb-3 flex flex-wrap items-baseline gap-2">
        <span className="text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>
          {title}
        </span>
        {chip ?? (ready ? <SamplingLine series={ready} /> : null)}
      </figcaption>
      {body}
      {footer ? footer(ready) : null}
      {footnote ? (
        <div className="mt-2 text-[12px] leading-[1.4]" style={{ color: "var(--ink-faint)" }}>
          {footnote}
        </div>
      ) : null}
    </figure>
  );
}

/**
 * The HiFi provenance row under EChart 1: SOURCE · SEGMENT · UNITS · TIMEZONE
 * · AS-OF · DIGEST. Each cell is a published fact or says it is not: the
 * series names its kind, its points are UTC milliseconds by contract, and the
 * as-of is the Hub's; segment, units and a content digest are not published.
 */
function ProvenanceRow({ hub, series, kind }: { hub: EvidenceHub; series: EvidenceSeries | null; kind: SeriesKind }) {
  const cells: [string, ReactNode][] = [
    ["source", <span key="source" title={series?.kind ?? kind}>{`evidence series ${humanise(series?.kind ?? kind)}`}</span>],
    ["segment", <FeLocalAbsent key="segment" id="series-segment-not-served" />],
    ["units", <FeLocalAbsent key="units" id="series-units-not-served" />],
    ["timezone", "UTC"],
    ["as-of", utcZ(hub.as_of_utc_ms)],
    [
      "digest",
      <FeLocalAbsent key="digest" id="series-digest-not-served" />,
    ],
  ];
  return (
    <div
      className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1 border-t pt-2 text-[10px]"
      style={{ borderColor: "var(--line-soft)" }}
      data-provenance={kind}
    >
      {cells.map(([label, value]) => (
        <span key={label} data-provenance-cell={label}>
          <span className="uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
            {label}
          </span>{" "}
          <span className="mono" style={{ color: "var(--ink)" }}>
            {value}
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * HiFi monthly cell tint: depth follows magnitude, `0.15 + 9·|r|`, capped at
 * 0.85. A colour depth for reading, not a number on screen — the value printed
 * under the cell is the server's own, rounded by DQ-08.
 */
export function monthTint(returnFraction: string): number {
  const magnitude = Math.abs(Number(returnFraction));
  if (!Number.isFinite(magnitude)) return 0.15;
  return Math.min(0.85, 0.15 + magnitude * 9);
}

/**
 * The served months with the best and the worst `return_fraction` — a pick among the served values,
 * never a recomputation. Null when fewer than two months exist (one month is neither).
 */
export function monthExtremes(points: readonly { month_start_utc_ms: number; return_fraction: string }[]): { best: number; worst: number } | null {
  let best: { at: number; value: number } | null = null;
  let worst: { at: number; value: number } | null = null;
  for (const point of points) {
    const value = Number(point.return_fraction);
    if (!Number.isFinite(value)) continue;
    if (best === null || value > best.value) best = { at: point.month_start_utc_ms, value };
    if (worst === null || value < worst.value) worst = { at: point.month_start_utc_ms, value };
  }
  return best === null || worst === null || best.at === worst.at ? null : { best: best.at, worst: worst.at };
}

function MonthlyHeat({ series }: { series: EvidenceSeries }) {
  const points = series.values as (MonthlyReturnPoint & Partial<EnrichedMonthPoint> & MonthFacts)[];
  const extremes = monthExtremes(points);
  const [active, setActive] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /* Cells fade in once, on the first mount of a dataset; a poll that re-renders never replays it. */
  const faded = useRef<string | null>(null);
  const signature = `${points[0]?.month_start_utc_ms ?? "-"}:${points.length}`;
  useEffect(() => {
    if (faded.current === signature) return;
    faded.current = signature;
    if (!smokeMotionAllowed()) return;
    root.current?.querySelectorAll<HTMLElement>("[data-month-cell]").forEach((cell, index) => {
      const target = Number(cell.style.opacity || 1);
      cell.animate?.([{ opacity: 0 }, { opacity: target }], { duration: 450, delay: Math.min(index * 18, 400), easing: "cubic-bezier(0.33, 1, 0.68, 1)", fill: "backwards" });
    });
  }, [signature]);
  return (
    <div ref={root} className="flex flex-wrap items-end gap-x-[3px] gap-y-2" data-chart="monthly" onMouseLeave={() => setActive(null)}>
      {points.map((point, index) => {
        const negative = point.return_fraction.trim().startsWith("-");
        /* enrich_analysis: a first/last month the scope only part-covers is drawn hatched, with its observation count. */
        const partial = point.partial === true;
        const coverage = monthCoverage(point);
        const month = new Date(point.month_start_utc_ms).toISOString().slice(0, 7);
        const shown = formatMetric(point.return_fraction, "fraction");
        /* HiFi tick: `7/26` — month without its zero, two-digit year. */
        const tick = `${month.slice(5).replace(/^0/, "")}/${month.slice(2, 4)}`;
        const rank = extremes?.best === point.month_start_utc_ms ? "best" : extremes?.worst === point.month_start_utc_ms ? "worst" : null;
        const detail = `${month} · ${shown ?? point.return_fraction} · exact ${point.return_fraction}${coverage}${rank ? ` · ${rank} month` : ""}`;
        const open = active === point.month_start_utc_ms;
        const side = index < points.length / 4 ? { left: 0 } : index > (points.length * 3) / 4 ? { right: 0 } : { left: "50%", transform: "translateX(-50%)" };
        return (
          <span
            key={point.month_start_utc_ms}
            className="relative flex min-w-[38px] max-w-[56px] flex-1 flex-col gap-0.5 outline-offset-1 focus-visible:outline focus-visible:outline-1"
            style={{ outlineColor: "var(--accent)" }}
            data-month={month}
            data-exact={point.return_fraction}
            data-month-partial={partial ? "true" : undefined}
            data-month-rank={rank ?? undefined}
            tabIndex={0}
            title={open ? undefined : detail}
            aria-label={detail}
            onMouseEnter={() => setActive(point.month_start_utc_ms)}
            onFocus={() => setActive(point.month_start_utc_ms)}
            onBlur={() => setActive(null)}
            onClick={() => setActive(point.month_start_utc_ms)}
          >
            <span
              className="block h-[26px] rounded-[3px]"
              data-month-cell
              style={{
                ...(partial
                  ? {
                      border: `1.5px dashed ${negative ? "var(--bad)" : "var(--good)"}`,
                      background: `repeating-linear-gradient(135deg, ${negative ? "var(--bad)" : "var(--good)"} 0 2px, transparent 2px 5px)`,
                      opacity: Math.max(0.6, monthTint(point.return_fraction)),
                    }
                  : { background: negative ? "var(--bad)" : "var(--good)", opacity: monthTint(point.return_fraction) }),
                ...(rank ? { boxShadow: "0 0 0 1.5px var(--paper-raised), 0 0 0 2.5px var(--ink)" } : {}),
              }}
            />
            <span
              className="mono text-center text-[8.5px]"
              style={{ color: negative ? "var(--bad)" : "var(--good)" }}
              data-month-value
            >
              {shown ?? point.return_fraction}
            </span>
            <span className="mono text-center text-[8px]" style={{ color: "var(--ink-faint)" }}>
              {tick}
            </span>
            {open ? (
              <span
                role="tooltip"
                className="mono pointer-events-none absolute bottom-full z-20 mb-1 whitespace-nowrap rounded-[2px] border px-2 py-1 text-[10px] leading-[1.5]"
                style={{ background: "var(--paper-raised)", borderColor: "var(--line)", color: "var(--ink)", ...side }}
                data-month-tooltip
              >
                {month} <b>{shown ?? point.return_fraction}</b>
                <br />
                <span style={{ color: "var(--ink-soft)" }}>exact {point.return_fraction}{coverage}{rank ? ` · ${rank} month` : ""}</span>
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------- retained passport */

/**
 * Why a run has no retained passport, in words that name the cause
 * (FE-S04-09). RF-05 CG-P13-09 made the cause typed: a `409` carries
 * `details.lane_state`, so the sentence is chosen from that and never from the
 * server's message text. Without a lane state (an older responder) the code
 * alone decides, with one generic sentence.
 */
function passportCause(refusal: EvidenceRefusal): { key: string; sentence: string } | null {
  if (refusal.laneState) {
    return { key: refusal.laneState, sentence: CURRENT_SOURCE_LANE_COPY[refusal.laneState] };
  }
  if (refusal.code === "RESEARCH_CURRENT_SOURCE_CONFLICT") {
    return {
      key: "NOT_RETAINED",
      sentence: "not retained yet — no sealed retained artifact exists for this run. Nothing here is read from the live output instead.",
    };
  }
  return null;
}

/** Profile words for the typed not-applicable answer. */
const RUN_PROFILE_WORDS: Record<string, string> = {
  P04_FIXED_QUALIFICATION: "the P04 fixed qualification",
};

/**
 * RF-05 CG-P13-09: the lane answered `200` — this run's profile is one it
 * never holds. That is a fact about the run, rendered as not applicable with
 * its reason, and it is not an error: nothing is pending, nothing to retry.
 */
function PassportNotApplicable({ answer }: { answer: CurrentSourceNotApplicable }) {
  const profile = RUN_PROFILE_WORDS[answer.lane.run_profile] ?? answer.lane.run_profile;
  const sentence =
    reasonCodeSentence(answer.lane.reason_code) ??
    `This run is bound to ${profile}, which the retained lane never holds. Nothing is pending.`;
  return (
    <div className="flex flex-col gap-1.5" data-passport-not-applicable>
      <p className="text-[11px] leading-[1.5]" style={{ color: "var(--ink-soft)" }} data-passport-cause="NOT_APPLICABLE">
        <Withheld availability={{ state: "NOT_APPLICABLE", reason_code: answer.lane.reason_code }} /> — {sentence} The
        lane retains <span className="mono">{answer.lane.retainable_profile_id}</span> runs only.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Pill data-run-profile={answer.lane.run_profile}>{answer.lane.run_profile}</Pill>
        <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }} title={answer.lane.run_adapter_contract_digest}>
          adapter contract {shortDigest(answer.lane.run_adapter_contract_digest, 12)}…
        </span>
      </div>
    </div>
  );
}

/**
 * Whether the passport read is skipped, and why. With a lifecycle block, only
 * an in-progress run is skipped — the lane would answer PENDING_SOURCE, and a
 * 409 on every visit is noise. Every other run is asked, and the lane's typed
 * answer is rendered. An older responder without the block keeps the RF-06
 * wave-A rule (skip a run the Hub says never sealed).
 */
function passportSkipOf(hub: EvidenceHub): { key: string; sentence: string } | null {
  const lifecycle = lifecycleOf(hub);
  if (lifecycle !== null) {
    if (lifecycle.phase === "IN_PROGRESS") {
      return { key: "PENDING_SOURCE", sentence: `${CURRENT_SOURCE_LANE_COPY.PENDING_SOURCE} It is read once the run seals.` };
    }
    /* W1: a failed / cancelled run that never sealed has no retained lane; asking it is a 409 on every visit. */
    if (endedWithoutEvidence(hub)) {
      return { key: "NOT_RETAINABLE", sentence: "Nothing sealed to read." };
    }
    return null;
  }
  const status = runStatus(hub);
  if (status !== null && ENDED_UNSEALED.has(status)) {
    return {
      key: "NOT_RETAINABLE",
      sentence: `not retainable — this run is ${status} and never sealed an output, so there is nothing to retain.`,
    };
  }
  if (hub.readiness === "NOT_READY" || (status !== null && LIVE.has(status))) {
    return {
      key: "NOT_SEALED",
      sentence: "not read — the hub has no sealed evidence for this run, so there is no retained output to ask for.",
    };
  }
  return null;
}

function PassportPanel({
  slot,
  onNeeded,
  skip,
}: {
  slot: PassportSlot;
  onNeeded: () => void;
  /** A typed reason not to ask: the run is still in progress (nothing to retain yet). */
  skip: { key: string; sentence: string } | null;
}) {
  /* FE-X-12, now server-driven: the read is skipped only while the Hub's
     lifecycle says the run is in progress; every other answer is the lane's. */
  const asks = skip === null;
  useEffect(() => {
    if (asks) onNeeded();
  }, [asks, onNeeded]);

  const refusal = slot.state === "refused" ? slot.refusal : null;
  const cause = refusal ? passportCause(refusal) : null;

  return (
    <section
      className="flex flex-col gap-2 rounded-[8px] border p-4"
      data-passport={skip ? "skipped" : slot.state}
      style={PANEL_STYLE}
    >
      <PanelLabel>retained source passport</PanelLabel>

      {skip ? (
        <p className="text-[11px] leading-[1.5]" style={{ color: "var(--ink-soft)" }} data-passport-cause={skip.key}>
          {skip.sentence}
        </p>
      ) : slot.state === "ready" ? (
        <RetainedPassport evidence={slot.evidence} />
      ) : slot.state === "not-applicable" ? (
        <PassportNotApplicable answer={slot.answer} />
      ) : refusal ? (
        <div className="flex flex-col gap-1" data-passport-refusal data-lane-state={refusal.laneState ?? undefined}>
          {cause ? (
            <>
              <p className="text-[11px] leading-[1.5]" style={{ color: "var(--ink-soft)" }} data-passport-cause={cause.key}>
                {cause.sentence}
              </p>
              {refusalDetail(refusal) ? (
                <p className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }} data-refusal-detail>
                  {refusalDetail(refusal)}
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-[11px] leading-[1.5]" style={{ color: "var(--ink-soft)" }}>
              <RefusalNote refusal={refusal} />
            </p>
          )}
        </div>
      ) : (
        <p className="mono text-[10px] italic" style={{ color: "var(--ink-faint)" }}>
          reading…
        </p>
      )}
    </section>
  );
}

function RetainedPassport({ evidence }: { evidence: CurrentSourceEvidence }) {
  const { passport, provenance } = evidence;
  const rows: [string, string, string][] = [
    /* Fewer words: final equity, account return and max drawdown are the hero tiles above; they are not printed twice. */
    ["initial equity", passport.initial_equity, "currency"],
    ["retained positions", String(passport.retained_position_count), "count"],
    ["observations", String(passport.artifact_table_rows.observations), "count"],
    ["folds", String(passport.artifact_table_rows.folds), "count"],
    ["trials", String(passport.artifact_table_rows.trials), "count"],
    ["candidates", String(passport.artifact_table_rows.candidates), "count"],
  ];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Pill data-profile={provenance.profile_id}>{provenance.profile_id}</Pill>
        <Pill data-source-adapter={provenance.source_adapter_id}>{provenance.source_adapter_id}</Pill>
        <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
          retained {utcZ(provenance.retained_at_utc_ms)}
        </span>
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-1.5">
        {rows.map(([label, value, unit]) => (
          <div key={label} className="flex flex-col" data-passport-row={label}>
            <dt className="text-[9px] uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
              {label}
            </dt>
            <dd className="mono text-[12px] font-semibold" title={value}>
              {formatMetric(value, unit) ?? value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-3">
        {(
          [
            ["route ledger", evidence.source_absences.route_ledger],
            ["audited fills", evidence.source_absences.audited_fills],
            ["benchmark", evidence.source_absences.benchmark],
          ] as const
        ).map(([label, fact]) => (
          <Withheld key={label} availability={fact.availability} what={label} />
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------- retained WFO lane (W3) */

/**
 * W3 · CG-P13-07 (A11): the claim cells a sealed retained WFO run answers,
 * verbatim QuantBT tokens in the HiFi order. A cell whose fact the source did
 * not publish keeps its place with the reason (spec 04 §22: never hide the
 * chip); `holdout` on the Delta WFO profile is a declaration (no holdout
 * segment), not a gap, and reads `n/a`.
 */
function RetainedClaimFields({
  claim,
  onJump,
}: {
  claim: CurrentSourceClaimStrip;
  onJump: (stage: EvidenceStage) => void;
}) {
  const cell = (
    name: string,
    fact: CurrentSourceClaimFact,
    stage: EvidenceStage,
    bar = false,
    detail?: string | null,
  ) => {
    if (fact.value === null) {
      return (
        <PassportField key={name} name={name} bar={bar} data-withheld={fact.state} data-claim-source={fact.source_key}>
          {fact.state === "NOT_APPLICABLE" ? (
            <span
              className="mono text-[12px]"
              style={{ color: "var(--ink-soft)" }}
              title={reasonTitle(fact.availability.state === "AVAILABLE" ? { state: "NOT_APPLICABLE", reason_code: fact.reason_code } as Availability : fact.availability as Availability)}
              data-claim-na
            >
              n/a
            </span>
          ) : (
            <Withheld availability={fact.availability as Availability} />
          )}
        </PassportField>
      );
    }
    const text = String(fact.value);
    /* QA S04: words in the read-out, the engine's token verbatim in the tooltip and `data-claim-value`. */
    const shown = typeof fact.value === "string" ? fact.value.toLowerCase().replace(/_/g, " ") : claimToken(fact.value);
    return (
      <PassportField key={name} name={name} bar={bar} data-claim-value={text} data-claim-source={fact.source_key}>
        <button
          type="button"
          className="mono text-left text-[12px]"
          style={{ color: "var(--ink)" }}
          aria-label={`${name} ${text} — jump to source`}
          title={`QuantBT ${fact.source_key} · ${text}${detail ? ` · ${detail}` : ""}`}
          onClick={() => onJump(stage)}
        >
          {shown}
          {detail ? (
            <span className="text-[10px]" style={{ color: "var(--ink-faint)" }}>
              {" "}
              · {detail.split(" → ").map((part) => humanise(part)).join(" → ")}
            </span>
          ) : null}
        </button>
      </PassportField>
    );
  };
  const contract = claim.execution_contract;
  const runtime = claim.runtime_authority;
  return (
    <>
      {cell("validation_claim", claim.validation_claim, "claim", true)}
      {cell("chronological_claim", claim.chronological_claim, "split")}
      {cell("oos_used_for_selection", claim.oos_used_for_selection, "search")}
      {cell("holdout_state", claim.holdout, "split")}
      {cell("causality_claim", claim.causality_claim, "claim")}
      {cell(
        "execution_contract",
        contract,
        "execute",
        false,
        contract.signal_phase && contract.fill_phase ? `${contract.signal_phase} → ${contract.fill_phase}` : null,
      )}
      {cell("runtime authority", runtime, "execute", false, runtime.final_account_runtime)}
    </>
  );
}

/** Verdict chip colours (HiFi `chipColors`): PASS green, WARN gold, DRAG filled red. */
const VERDICT_TONE: Record<string, string> = {
  PASS: "var(--good)",
  WARN: "var(--accent-2)",
  DRAG: "var(--bad)",
  NOT_EVALUATED: "var(--ink-faint)",
};

function signedRatio(value: string | null): string | null {
  const shown = formatRatio(value);
  if (shown === null || value === null) return null;
  return value.trim().startsWith("-") ? shown : `+${shown}`;
}

/** `−0.38%` — the fraction as a percentage, the screen's minus. */
function percentOf(value: string | null): string | null {
  return formatMetric(value, "fraction");
}

/**
 * W3 · CG-P13-08 (A09): the HiFi per-fold verdict table on the retained WFO
 * lane. Every number is QuantBT's (S_OOS, decay, trades) or a retained-path
 * derivation named in the rule footer (max DD, fold return, worst bar); the
 * verdict is the server's rule output — no threshold lives in this file.
 * Rows are worst first as served; "by fold" only reorders them.
 */
function RetainedVerdictTable({
  verdicts,
  runId,
  cursor,
  onFold,
}: {
  verdicts: CurrentSourceFoldVerdicts;
  runId: string;
  cursor: EvidenceCursor;
  onFold: (fold: number) => void;
}) {
    const [order, setOrder] = useState<"worst" | "fold">("worst");
  const rows = order === "worst" ? verdicts.rows : [...verdicts.rows].sort((a, b) => a.source_ordinal - b.source_ordinal);
  const { counts, rule } = verdicts;
  const meanOos = formatRatio(verdicts.mean_oos_sharpe);
  const meanDecay = signedRatio(verdicts.mean_decay);
  const dragging = verdicts.rows.filter((row) => row.verdict === "DRAG");
  /* The thresholds and the provenance of each column are the rule's own words, kept in the (i) tooltip. */
  const ruleShort = /\bv\d+$/.exec(rule.version)?.[0] ?? rule.version;
  /* B11 S04/S05: the causal profile scores each fold on its OWN selection (inner-validation IS mean vs that fold's outer OOS). */
  const causalBasis = rule.score_basis === "INNER_VALIDATION_IS_MEAN_AND_OUTER_FOLD_OOS";
  const selectedWord = causalBasis ? "each fold's own selected parameters" : "the selected parameters";
  const ruleText =
    `${rule.version}: ${
      causalBasis
        ? "IS is the inner-validation mean, S_OOS is the fold's own outer OOS, decay is inner IS mean minus outer OOS (each fold's own selection), trades are that fold's outer OOS count"
        : "S_OOS, decay and trades are QuantBT's per-fold score of the selected parameters"
    }; max dd, contribution ` +
    `and the worst bar are read from the retained equity inside each test window. ` +
    `PASS needs S_OOS ≥ ${rule.pass.oos_sharpe_min}, decay ≤ ${rule.pass.decay_max} and max dd ≥ ${percentOf(rule.pass.max_drawdown_min)}; ` +
    `one criterion inside S_OOS ≥ ${rule.warn.oos_sharpe_min} / decay ≤ ${rule.warn.decay_max} / max dd ≥ ${percentOf(rule.warn.max_drawdown_min)} is WARN; ` +
    `anything else is DRAG. The server applies the rule.`;

  return (
    <section
      className="overflow-x-auto rounded-[6px] border"
      data-retained-verdicts={verdicts.state}
      data-score-basis={rule.score_basis}
      data-scrolls-sideways
      role="region"
      aria-label="Per-fold verdict table; scrolls sideways when narrow"
      tabIndex={0}
      style={{ borderColor: "var(--line)", ...SCROLL_SHADOW_STYLE }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: "var(--line)" }}>
        <span className="inline-flex flex-wrap items-center gap-2.5">
          <PanelLabel>per-fold verdict</PanelLabel>
          <span className="mono text-[9px]" style={{ color: "var(--ink-soft)" }} data-verdict-summary>
            {counts.drag} drag · {counts.warn} warn · {counts.pass} pass
            {counts.not_evaluated > 0 ? ` · ${counts.not_evaluated} not evaluated` : ""}
            {meanOos !== null ? (
              <span title={`${verdicts.mean_oos_sharpe} · mean S_OOS of ${selectedWord}`} data-verdict-fact="mean_oos_sharpe">
                {" "}
                — OOS {meanOos}
              </span>
            ) : null}
            {meanDecay !== null ? (
              <span title={`${verdicts.mean_decay} · mean decay of ${selectedWord}`} data-verdict-fact="mean_decay">
                , decay {meanDecay}
              </span>
            ) : null}
          </span>
        </span>
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {(
            [
              ["fold", "by fold"],
              ["worst", "worst first"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={order === key}
              data-verdict-sort={key}
              onClick={() => setOrder(key)}
              className="mono rounded-full border px-[9px] py-px text-[9px]"
              style={{
                borderColor: order === key ? "var(--accent)" : "var(--line)",
                background: order === key ? "var(--accent-soft)" : "var(--paper-raised)",
                color: order === key ? "var(--accent)" : "var(--ink-soft)",
              }}
            >
              {label}
            </button>
          ))}
          <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
            {rule.version}
          </span>
        </span>
      </div>
      <table className="w-full min-w-[980px] border-collapse text-[12px]">
        <thead>
          <tr>
            {VERDICT_COLUMNS.map(([label, align]) => (
              <th
                key={label}
                scope="col"
                className="border-b px-3 py-[7px] text-[10px] font-medium uppercase tracking-[.07em]"
                style={{ color: "var(--ink-faint)", borderColor: "var(--line)", textAlign: align, minWidth: label === "OOS sharpe" ? 150 : undefined }}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const fold = row.source_ordinal + 1;
            const current = cursor.fold === fold;
            const tone = VERDICT_TONE[row.verdict] ?? "var(--ink-faint)";
            const oos = row.oos_sharpe === null ? null : Number(row.oos_sharpe);
            const decay = row.decay === null ? null : Number(row.decay);
            const width = oos === null ? 0 : Math.max(0, Math.min(100, (oos / 1.5) * 100));
            const contribution = row.return_fraction === null ? null : Number(row.return_fraction);
            const withheld = (why: string) => (
              <span className="text-[10.5px] italic" style={{ color: "var(--ink-faint)" }} title={why}>
                not published
              </span>
            );
            const reason = row.reason_code ?? "RETAINED_FOLD_FACT_NOT_PUBLISHED";
            return (
              <tr
                key={row.fold_id}
                data-verdict-row={row.fold_id}
                data-verdict={row.verdict}
                data-current={current}
                aria-selected={current}
                tabIndex={0}
                title="move the cursor to this fold"
                onClick={() => onFold(fold)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onFold(fold);
                  }
                }}
                className="cursor-pointer"
                style={{
                  borderTop: "1px solid var(--line-soft)",
                  background: current ? "var(--accent-soft)" : "transparent",
                  boxShadow: `inset 2px 0 0 ${current ? "var(--accent)" : "transparent"}`,
                }}
              >
                <td
                  className="mono px-3 py-1.5"
                  title={
                    row.selected_parameters
                      ? `retained source fold id ${row.fold_id}\nown selection · ${Object.entries(row.selected_parameters).map(([k, v]) => `${k} = ${v}`).join(", ")}`
                      : `retained source fold id ${row.fold_id}`
                  }
                  data-fold-score-basis={row.score_basis}
                >
                  {foldId(fold)}
                </td>
                <td className="px-3 py-1.5">
                  <span className="flex items-center gap-2">
                    <span className="relative h-2 flex-1 border" style={{ background: "var(--paper-sunken)", borderColor: "var(--line-soft)" }}>
                      <span
                        className="absolute bottom-0 left-0 top-0"
                        data-oos-bar={Math.round(width)}
                        style={{ width: `${width}%`, background: row.verdict === "DRAG" ? "var(--bad)" : "var(--role-oos)" }}
                      />
                    </span>
                    <span className="mono w-[44px] text-right" title={row.oos_sharpe ?? reason} data-exact={row.oos_sharpe ?? undefined}>
                      {formatRatio(row.oos_sharpe) ?? withheld(reason)}
                    </span>
                  </span>
                </td>
                <td
                  className="mono px-3 py-1.5 text-right"
                  style={{ color: decay !== null && decay > 0.3 ? "var(--bad)" : "var(--ink)" }}
                  title={row.decay ?? reason}
                >
                  {signedRatio(row.decay) ?? withheld(reason)}
                </td>
                <td className="mono px-3 py-1.5 text-right" title={row.oos_trades ?? reason}>
                  {formatMetric(row.oos_trades, "count") ?? withheld(reason)}
                </td>
                <td className="mono px-3 py-1.5 text-right" style={{ color: "var(--bad)" }} title={row.max_drawdown_fraction ?? reason}>
                  {percentOf(row.max_drawdown_fraction) ?? withheld(reason)}
                </td>
                <td
                  className="mono px-3 py-1.5 text-right"
                  style={{ color: contribution !== null && contribution < 0.02 ? "var(--accent-2)" : "var(--good)" }}
                  title={row.return_fraction !== null ? `${row.return_fraction} · fold return over its test window, from retained equity (compounds, not additive points)` : reason}
                >
                  {percentOf(row.return_fraction) ?? withheld(reason)}
                </td>
                <td className="px-3 py-1.5 text-[11px]" style={{ color: "var(--ink-soft)" }} title={row.worst_return_fraction ?? reason}>
                  {row.worst_return_fraction !== null && row.worst_at_utc_ms !== null
                    ? `${percentOf(row.worst_return_fraction)} single bar · ${utcZ(row.worst_at_utc_ms)}`
                    : withheld(reason)}
                </td>
                <td className="px-3 py-1.5">
                  <span
                    className="mono rounded-full border px-2 py-px text-[9px] font-bold tracking-[.06em]"
                    data-verdict-chip={row.verdict}
                    title={
                      row.verdict === "NOT_EVALUATED"
                        ? reasonTitle({ state: "NOT_PUBLISHED", reason_code: row.reason_code } as Availability)
                        : row.failed_criteria.length > 0
                          ? `misses ${row.failed_criteria.join(", ").toLowerCase().replace(/_/g, " ")} under ${rule.version}`
                          : `meets every ${rule.version} bound`
                    }
                    style={{
                      borderColor: tone,
                      color: row.verdict === "DRAG" ? "var(--paper-raised)" : tone,
                      background: row.verdict === "DRAG" ? tone : "var(--paper-raised)",
                    }}
                  >
                    {humanise(row.verdict)}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-1.5" onClick={(event) => event.stopPropagation()}>
                  <Link
                    to={runScreenHref(runId, "search", cursor, { fold })}
                    className="mono text-[10px]"
                    style={{ color: row.drag_target === "search" ? "var(--bad)" : "var(--accent)" }}
                    data-verdict-open="search"
                  >
                    search
                  </Link>{" "}
                  <span style={{ color: "var(--line)" }}>·</span>{" "}
                  <Link
                    to={runScreenHref(runId, "execute", cursor, { fold })}
                    className="mono text-[10px]"
                    style={{ color: row.drag_target === "execute" ? "var(--bad)" : "var(--accent)" }}
                    data-verdict-open="replay"
                  >
                    replay
                  </Link>
                </td>
              </tr>
            );
          })}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={VERDICT_COLUMNS.length} className="px-3 py-1.5 text-[11px]" style={{ color: "var(--ink-soft)" }}>
                <Withheld availability={verdicts.availability as Availability} what="per-fold metrics" />
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <div
        className="border-t px-3 py-[7px] text-[10.5px] leading-[1.5]"
        style={{ borderColor: "var(--line-soft)", color: "var(--ink-soft)" }}
        data-verdict-foot
      >
        {dragging.length > 0
          ? `${dragging.map((row) => foldId(row.source_ordinal + 1)).join(", ")} ${dragging.length === 1 ? "drags" : "drag"} · `
          : ""}
        <span
          tabIndex={0}
          role="note"
          data-verdict-rule={rule.version}
          aria-label={ruleText}
          title={ruleText}
          className="cursor-help"
        >
          rule {ruleShort}{" "}
          <InfoMark />
        </span>
      </div>
    </section>
  );
}

/**
 * W3 · CG-P13-05 (A02): the retained equity relation's caption. It says how
 * many of the retained observations are drawn, and — whatever was drawn —
 * where the whole relation's extrema are, so a sample never hides a trough.
 */
function RetainedSampleLine({ series }: { series: CurrentSourceEvidenceSeries }) {
  const sample = series.source_sample;
  const envelope = sample.envelope;
  const full = sample.sampling === "FULL";
  return (
    <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }} data-retained-sampling={sample.sampling}>
      {full
        ? `all ${formatMetric(sample.source_observation_count, "count")} points`
        : `${formatMetric(sample.emitted_point_count, "count")} of ${formatMetric(sample.source_observation_count, "count")} points · extrema kept`}
      {envelope ? (
        <span className="sr-only" data-envelope title={`min equity ${envelope.min_equity} at ${utcZ(envelope.min_equity_at_utc_ms)} · max equity ${envelope.max_equity} at ${utcZ(envelope.max_equity_at_utc_ms)} · deepest drawdown ${envelope.min_drawdown_fraction} at ${utcZ(envelope.min_drawdown_at_utc_ms)}`}>
          {" "}
          · range {formatMetric(envelope.min_equity, "currency")} – {formatMetric(envelope.max_equity, "currency")} · deepest
          drawdown {percentOf(envelope.min_drawdown_fraction)} at {utcZ(envelope.min_drawdown_at_utc_ms)}
        </span>
      ) : null}
    </span>
  );
}

function RetainedEquityPanels({
  slot,
  onNeeded,
  boundaries,
  inSampleAbsence,
  inSample,
  title = "Equity — stitched OOS account",
  windowLabel,
  windowBands: bands,
  isFullSample = false,
}: {
  slot: RetainedSeriesSlot;
  onNeeded: () => void;
  boundaries: FoldBoundary[];
  /** E11 / audit 04-7: why this chart has no IS series. */
  inSampleAbsence: Availability;
  inSample?: RetainedAnalytics["in_sample_equity"];
  title?: string;
  windowLabel?: "IS" | "Holdout" | "Full Sample" | "All";
  windowBands?: readonly WindowBand[] | null;
  isFullSample?: boolean;
}) {
  useEffect(() => {
    onNeeded();
  }, [onNeeded]);
  const ready = slot.state === "ready" ? slot.series : null;
  const points = ready ? (ready.values as EquityPoint[]) : null;
  const state = (body: (points: EquityPoint[]) => ReactNode) =>
    slot.state === "refused" ? (
      <p className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
        <RefusalNote refusal={slot.refusal} />
      </p>
    ) : points === null ? (
      <p className="mono text-[10px] italic" style={{ color: "var(--ink-faint)" }}>
        reading…
      </p>
    ) : points.length === 0 ? (
      <p className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
        no series in artifact — see manifest
      </p>
    ) : (
      body(points)
    );
  return (
    <>
      <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-retained-series="EQUITY" data-series-state={slot.state}>
        <figcaption className="mb-3 flex flex-wrap items-baseline gap-2">
          <span className="text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>
            {title}
          </span>
          {ready ? <RetainedSampleLine series={ready} /> : null}
        </figcaption>
        {state((drawn) => (
          <ChartFrame height={380}>
            <EquityChart points={drawn} boundaries={boundaries} inSample={inSample?.state === "AVAILABLE" ? inSample.points : undefined} bands={bands} windowLabel={windowLabel} />
          </ChartFrame>
        ))}
        {/* Bind the separately published IS curve, or keep the lane's own
            typed absence. The idle prefix of a WFO account is not IS. */}
        {inSample?.state === "AVAILABLE" ? <InSampleNote curve={inSample} /> : !isFullSample ? <p
          className="mt-2 text-[11px] leading-[1.45]"
          style={{ color: "var(--ink-soft)" }}
          data-series-absent="EQUITY_IS"
          data-absence-reason={feLocalAbsenceId(inSampleAbsence.reason_code) === null ? inSampleAbsence.reason_code ?? undefined : undefined}
        >
          <Withheld availability={inSampleAbsence} what="IS equity" />
        </p> : null}
        {ready ? (
          <div className="mono mt-2 flex flex-wrap gap-x-4 text-[9.5px]" style={{ color: "var(--ink-faint)" }} data-retained-provenance>
            <span>source retained current-source · {ready.provenance.profile_id}</span>
            <span>units currency · UTC</span>
            <span title={ready.provenance.retained_import_digest}>retained import {shortDigest(ready.provenance.retained_import_digest, 12)}…</span>
          </div>
        ) : null}
      </figure>
      <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-retained-series="UNDERWATER" data-series-state={slot.state}>
        <figcaption className="mb-3 flex flex-wrap items-baseline gap-2">
          <span className="text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>
            Underwater — drawdown derived from equity
          </span>
        </figcaption>
        {state((drawn) => (
          <ChartFrame height={180}>
            <DrawdownChart points={drawn} boundaries={boundaries} bands={bands} windowLabel={windowLabel} />
          </ChartFrame>
        ))}
        <div className="mt-2 text-[12px] leading-[1.4]" style={{ color: "var(--ink-faint)" }}>
          <span data-fold-boundaries={boundaries.length}>
            {isFullSample
              ? "full sample calibration · no fold split"
              : bands && bands.length > 1
                ? "dashed = window & fold split boundaries"
                : boundaries.length > 0
                  ? "dashed = fold test start"
                  : "fold starts — not published"}
          </span>
        </div>
      </figure>
    </>
  );
}

/* ------------------------------------------------------------------ tabs */

function TabHeading({
  title,
  subtitle,
  to,
  tip,
  dive,
}: {
  title: string;
  subtitle?: string;
  /** F2b: the full stage screen this heading opens, with the run, fold and window kept. */
  to?: string;
  tip?: string;
  dive?: string;
}) {
  return (
    <div data-tab-heading>
      <h2 className="text-[23px] font-normal" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>
        {to ? (
          <Link
            to={to}
            data-deep-dive={dive}
            title={tip}
            aria-label={tip ? `${title} — ${tip}` : title}
            className="group inline-flex items-baseline gap-1.5"
            style={{ color: "inherit" }}
          >
            {title}
            <svg aria-hidden="true" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" className="opacity-60 transition-opacity group-hover:opacity-100" style={{ color: "var(--accent)" }}>
              <path d="M3 9 9 3M4.5 3H9v4.5" />
            </svg>
          </Link>
        ) : (
          title
        )}
      </h2>
      {subtitle ? (
        <p className="mt-0.5 text-[13.5px] italic" style={{ fontFamily: "var(--font-display)", color: "var(--ink-faint)" }}>
          {subtitle}
        </p>
      ) : null}
    </div>
  );
}

/** One HiFi segmented control: buttons in a bordered, clipped strip. */
function Segmented({
  options,
  label,
  ...rest
}: {
  options: { label: string; on: boolean; why?: string; onSelect?: () => void }[];
  label: string;
} & Record<string, unknown>) {
  return (
    <span
      className="inline-flex overflow-hidden rounded-[6px] border"
      style={{ borderColor: "var(--line)" }}
      role="group"
      aria-label={label}
      {...rest}
    >
      {options.map((entry) => (
        <button
          key={entry.label}
          type="button"
          /* Only the published choice is live; the rest keep their place, and
             their title says why they cannot be chosen. */
          disabled={!entry.on && !entry.onSelect}
          aria-pressed={entry.on}
          title={entry.why}
          data-segment={entry.label}
          onClick={entry.onSelect && !entry.on ? entry.onSelect : undefined}
          className="mono border-r px-3.5 py-1 text-[11px] last:border-r-0"
          style={{
            borderColor: "var(--line)",
            background: entry.on ? "var(--accent-soft)" : "var(--paper-raised)",
            color: entry.on ? "var(--accent)" : "var(--ink-soft)",
            cursor: entry.on ? "default" : entry.onSelect ? "pointer" : "not-allowed",
          }}
        >
          {entry.label}
        </button>
      ))}
    </span>
  );
}

/** A window's tooltip: the block's state word and its reason code, else the Hub's own sentence. */
function windowWhy(window: { state: string; reason_code: string | null } | undefined, fallback: string): string {
  if (window === undefined || window.state === "AVAILABLE") return fallback;
  const word = WITHHELD_WORDS[window.state as keyof typeof WITHHELD_WORDS] ?? window.state;
  return window.reason_code !== null ? `${word} · ${window.reason_code}` : word;
}

/**
 * The HiFi window switcher and the capital toggle. The Hub publishes the OOS
 * window only and one equity series in account currency, so OOS and Capital
 * are the live choices and the others keep their place with the reason.
 */
function WindowSwitcher({
  window: active,
  onWindow,
  windows = null,
  isFullSample = false,
  hasUnifiedBands = false,
}: {
  window: EvidenceWindow;
  onWindow: (next: EvidenceWindow) => void;
  /** enrich_analysis: each window's own state and reason code, in place of the Hub's blanket sentence. */
  windows?: Record<EvidenceWindow, EnrichedAnalysis["windows"]["is"]> | null;
  isFullSample?: boolean;
  hasUnifiedBands?: boolean;
}) {
  /* F2b: IS / OOS / Holdout write `?window=` (the vocabulary S08 reads). Mode 5 full-sample exposes one unified window. */
  const notWindow = "no reason code was served for this window";
  const choice = (value: EvidenceWindow, label: string, why: string) => ({
    label,
    on: active === value,
    why,
    onSelect: () => onWindow(value),
  });
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5" data-window-switcher data-full-sample={isFullSample ? "true" : undefined}>
      <div className="flex flex-wrap items-center gap-2.5">
        {isFullSample ? (
          <Segmented
            label="window"
            options={[
              {
                label: "Full Sample (All)",
                on: true,
                why: "Mode 5 full-sample calibration — single unified window across all bars (no separate IS / Holdout split)",
              },
            ]}
          />
        ) : (
          <Segmented
            label="window"
            options={[
              choice("is", "IS", `#window=is — ${windowWhy(windows?.is, notWindow)}`),
              choice(
                "oos",
                "OOS",
                `#window=oos — ${hasUnifiedBands ? "unified curve with IS / OOS / Holdout split dividers" : "the window every metric and series on this tab describes"}${windows && windows.oos.state !== "AVAILABLE" ? ` · ${windowWhy(windows.oos, "")}` : ""}`,
              ),
              choice("holdout", "Holdout Live", `#window=holdout — ${windowWhy(windows?.holdout, notWindow)}`),
              { label: "Compare", on: false, why: `Compare needs the IS window — ${windowWhy(windows?.is, "not published")}` },
            ]}
          />
        )}
        {isFullSample || active === "oos" ? (
          <span
            className="mono border-l-2 pl-1.5 text-[10px]"
            style={{ color: "var(--accent-2)", borderColor: "var(--accent-2)" }}
            data-window-disclosure
            title={isFullSample ? "Full-sample calibration uses the complete series; no untouched out-of-sample window was held out." : WINDOW_DISCLOSURE_RULE}
          >
            {isFullSample ? "full sample · all bars (no holdout)" : WINDOW_DISCLOSURE}
          </span>
        ) : null}
      </div>
      <Segmented
        label="equity scale"
        data-capital-toggle
        options={[
          { label: "Capital", on: true, why: "equity as the account holds it" },
          { label: "Rebased 100", on: false, why: "rebased to 100 — drawn in the strategy-vs-benchmark chart" },
        ]}
      />
    </div>
  );
}

/**
 * F2b: what a window the Hub does not publish shows in place of the OOS numbers.
 * A typed absence, with the two screens that do read that window one click away.
 */
function WindowAbsent({
  window: active,
  runId,
  cursor,
  availability = { state: "NOT_PUBLISHED", reason_code: null },
}: {
  window: EvidenceWindow;
  runId: string;
  cursor: EvidenceCursor;
  /** enrich_analysis: the window's own typed state and reason code. */
  availability?: Availability;
}) {
  const label = active === "is" ? "IS" : "Holdout";
  return (
    <section
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[8px] border px-3.5 py-3"
      data-window-absent={active}
      style={PANEL_STYLE}
    >
      <PanelLabel>{label} window</PanelLabel>
      <Withheld availability={availability} what={`${label} window metrics`} />
      {availability.reason_code !== null && feLocalAbsenceId(availability.reason_code) === null ? (
        <span className="mono text-[10px]" style={{ color: "var(--ink-soft)" }} data-window-reason title={reasonTitle(availability)}>
          {availability.reason_code}
        </span>
      ) : null}
      <span className="ml-auto inline-flex flex-wrap gap-2">
        <Link
          to={runScreenHref(runId, "split", cursor, { window: active })}
          data-window-open="split"
          title={`Stage 1 · Split — the ${label} bands, fold ${cursor.fold}`}
          className="mono rounded-[6px] border px-3 py-1 text-[10px] uppercase tracking-[.05em]"
          style={{ color: "var(--accent)", borderColor: "var(--accent)" }}
        >
          S1 split →
        </Link>
        <Link
          to={runScreenHref(runId, "execute", cursor, { window: active })}
          data-window-open="execute"
          title={`Stage 4 · Execute replay — the ${label} window, fold ${cursor.fold}`}
          className="mono rounded-[6px] border px-3 py-1 text-[10px] uppercase tracking-[.05em]"
          style={{ color: "var(--accent)", borderColor: "var(--accent)" }}
        >
          S4 replay →
        </Link>
      </span>
    </section>
  );
}

/** Per-fold verdict columns, in the HiFi's order and alignment. */
const VERDICT_COLUMNS: [string, "left" | "right"][] = [
  ["fold", "left"],
  ["OOS sharpe", "left"],
  ["Δ decay", "right"],
  ["trades", "right"],
  ["max dd", "right"],
  ["contribution", "right"],
  ["worst moment", "left"],
  ["verdict", "left"],
  ["open", "left"],
];

/**
 * The per-fold verdict table, kept at full shape (DQ-14): header, sort pills
 * and column heads, with one row saying the rows are not published.
 */
/**
 * The verdict header (spec 04 §2.6: "5 folds · 3 PASS · 1 WARN · 1 DRAG — OOS
 * 1.186, decay +0.18 …"), in the slot the HiFi gives it — the per-fold
 * table's header. Each clause is printed only from a published fact (DQ-15):
 * the fold count is the observed set, the verdict tally is left to the
 * header's "per-fold metrics · not published" note (CG-P13-08), and OOS
 * Sharpe and decay are the registry-v3 values or their typed absences. The spec's closing clause about the claim is not asserted.
 */
function VerdictSummary({ hub }: { hub: EvidenceHub }) {
  const laneReadFailed = useContext(LaneReadFailedContext);
  const perFoldNotApplicable = hub.source_absences.per_fold_metrics?.state === "NOT_APPLICABLE";
  const folds = hub.core.fold_navigation;
  const observed = folds && isAvailable(folds.availability) ? (folds.published_fold_count ?? folds.observed_folds.length) : null;
  const metrics = hub.oos_performance?.metrics ?? [];
  const sharpe = metrics.find((metric) => metric.key === "OOS_SHARPE");
  const decay = metrics.find((metric) => metric.key === "OOS_SHARPE_DECAY");
  const clause = (metric: PerformanceMetric | undefined, name: string, signed: boolean) => {
    if (metric === undefined) return null;
    if (isAvailable(metric.availability) && metric.value !== null) {
      const shown = formatRatio(metric.value);
      const sign = signed && !metric.value.trim().startsWith("-") ? "+" : "";
      return (
        <span data-verdict-fact={metric.key} data-exact={metric.value} title={metric.value}>
          {name} {sign}
          {shown ?? metric.value}
        </span>
      );
    }
    /* QA S04-U8: the table under this header already says `per-fold metrics — not applicable`; the header
       does not repeat the same absence as two more clauses. */
    if (perFoldNotApplicable) return null;
    if (laneReadFailed && metric.availability.state === "NOT_PUBLISHED") {
      return (
        <span data-verdict-fact={metric.key} data-withheld="NOT_READ">
          {name} not read
        </span>
      );
    }
    return (
      <span data-verdict-fact={metric.key} data-withheld={metric.availability.state} title={reasonTitle(metric.availability)}>
        {name} {WITHHELD_WORDS[metric.availability.state]}
      </span>
    );
  };
  const sharpeClause = clause(sharpe, "OOS Sharpe", false);
  const decayClause = clause(decay, "decay", true);
  return (
    <span className="mono text-[9px]" style={{ color: "var(--ink-soft)" }} data-verdict-summary>
      {observed !== null ? `${observed} observed ${observed === 1 ? "fold" : "folds"}` : "observed folds not published"}
      {sharpeClause !== null || decayClause !== null ? " — " : null}
      {sharpeClause}
      {sharpeClause !== null && decayClause !== null ? ", " : null}
      {decayClause}
    </span>
  );
}

function VerdictTable({ hub }: { hub: EvidenceHub }) {
  const perFold = hub.source_absences.per_fold_metrics;
  return (
    <section
      className="overflow-x-auto rounded-[6px] border"
      data-gap="per-fold-verdict"
      style={{ borderColor: "var(--line)", background: "var(--paper-raised)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: "var(--line)" }}>
        <span className="inline-flex flex-wrap items-center gap-2.5">
          <PanelLabel>per-fold verdict</PanelLabel>
          <VerdictSummary hub={hub} />
        </span>
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {[
            ["by fold", true],
            ["worst first", false],
          ].map(([label, on]) => (
            <button
              key={String(label)}
              type="button"
              disabled
              title="no per-fold rows are published to sort"
              className="mono rounded-full border px-[9px] py-px text-[9px]"
              style={{
                borderColor: on ? "var(--accent)" : "var(--line)",
                background: on ? "var(--accent-soft)" : "var(--paper-raised)",
                color: on ? "var(--accent)" : "var(--ink-soft)",
                cursor: "not-allowed",
              }}
            >
              {label}
            </button>
          ))}
        </span>
      </div>
      <table className="w-full min-w-[980px] border-collapse text-[12px]">
        <thead>
          <tr>
            {VERDICT_COLUMNS.map(([label, align]) => (
              <th
                key={label}
                scope="col"
                className="border-b px-3 py-[7px] text-[10px] font-medium uppercase tracking-[.07em]"
                style={{ color: "var(--ink-faint)", borderColor: "var(--line)", textAlign: align }}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={VERDICT_COLUMNS.length} className="px-3 py-1.5 text-[11px]" style={{ color: "var(--ink-soft)" }}>
              {perFold ? <Withheld availability={perFold} what="per-fold metrics" /> : <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what="per-fold metrics" />}
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/* ------------------------------------------------ W3b · retained headline */

/** E11: the lane's own run-level OOS trade count block (`fold_verdicts`). */
type RetainedTotalTrades = {
  state: "AVAILABLE" | "NOT_PUBLISHED";
  reason_code: string | null;
  value: number | null;
  basis: string;
  folds_counted: number;
  folds: number;
};

/** A retained absence the UI names itself: the lane has no field for it. */
const RETAINED_NO_FIELD: Availability = { state: "NOT_PUBLISHED", reason_code: "UI_RETAINED_LANE_HAS_NO_FIELD" };
const RETAINED_NO_SERIES: Availability = { state: "NOT_PUBLISHED", reason_code: "UI_RETAINED_LANE_HAS_NO_SERIES" };

/** One headline tile on a retained WFO run: a value the lane published, or its typed absence. */
export interface RetainedTileFact {
  key: TileKey;
  label: string;
  /** The exact server string, or null with `absence`. */
  value: string | null;
  unit: "currency" | "fraction" | "count" | "ratio";
  /** The tile foot: where the value comes from, in the lane's words. */
  foot: string;
  absence: Availability | null;
}

const RETAINED_LABEL: Partial<Record<TileKey, string>> = {
  FINAL_EQUITY: "Final equity",
  NET_RETURN_FRACTION: "Net return",
  MAX_DRAWDOWN_FRACTION: "Max drawdown",
  TRADE_COUNT: "Trade count",
  OOS_SORTINO: "OOS Sortino",
  OOS_CAGR_FRACTION: "OOS CAGR",
  OOS_PROFIT_FACTOR: "OOS profit factor",
  OOS_LONG_HIT_RATE_FRACTION: "OOS long-bar hit rate",
  OOS_SHORT_HIT_RATE_FRACTION: "OOS short-bar hit rate",
  BARS_PROCESSED: "Bars processed",
  INITIAL_EQUITY: "Initial equity",
  BENCHMARK_RETURN_FRACTION: "Benchmark return",
  FUNDING_TOTAL: "Funding total",
};

function laneAbsence(entry: { state: string; reason_code?: string | null } | null | undefined, fallback: Availability): Availability {
  return entry ? { state: entry.state as Availability["state"], reason_code: entry.reason_code ?? null } : fallback;
}

/**
 * W3b — the fifteen headline tiles of a sealed retained WFO run, in the HiFi
 * order. The P04 hub answers this run with its own NOT_PUBLISHED; the retained
 * lane is the authority, so a tile shows the lane's value (the passport, or the
 * verdict block's fold means, labelled as such) or the lane's own absence.
 * Nothing is computed here: a mean over folds is the server's `mean_*`.
 */
export function retainedTiles(evidence: CurrentSourceEvidence): RetainedTileFact[] {
  const passport = evidence.passport;
  const verdicts = (evidence as Partial<CurrentSourceEvidence>).fold_verdicts ?? null;
  const absences = (evidence as Partial<CurrentSourceEvidence>).source_absences ?? null;
  const verdictsOk = verdicts !== null && verdicts.state === "AVAILABLE";
  const ACCOUNT = "retained stitched account";
  const fact = (
    key: TileKey,
    value: string | number | null | undefined,
    unit: RetainedTileFact["unit"],
    foot: string,
    absence: Availability = RETAINED_NO_FIELD,
    label?: string,
  ): RetainedTileFact => ({
    key,
    label: label ?? RETAINED_LABEL[key] ?? key,
    value: value === null || value === undefined ? null : String(value),
    unit,
    foot,
    absence: value === null || value === undefined ? absence : null,
  });
  return TILE_ORDER.slice(0, HERO_TILES).map((key) => {
    switch (key) {
      case "FINAL_EQUITY":
        return fact(key, passport.final_equity, "currency", `${ACCOUNT} · currency · source-derived`);
      case "NET_RETURN_FRACTION": {
        /* F1 (2_wiring S04): the passport's `net_return_fraction` is the stitched ACCOUNT's return,
           not the OOS return. E14 serves the OOS one as `summary_analytics.net_oos_return`; when it
           is served the tile is that fact under its own scope, otherwise the account value is kept
           and called what it is. */
        const oos = (evidence as Partial<CurrentSourceEvidence>).summary_analytics?.net_oos_return ?? null;
        if (oos !== null && oos.state === "AVAILABLE" && oos.value !== null) {
          const origin = oos.origin === "ENGINE_DIRECT" ? "engine-direct" : "source-derived";
          return fact(key, oos.value, "fraction", `${oos.scope.toLowerCase()} · percent · ${origin}`, RETAINED_NO_FIELD, "Net OOS return");
        }
        return fact(key, passport.net_return_fraction, "fraction", `${ACCOUNT} · percent · source-derived`, RETAINED_NO_FIELD, "Account return");
      }
      case "MAX_DRAWDOWN_FRACTION":
        return fact(key, passport.max_drawdown_fraction, "fraction", `${ACCOUNT} · percent · source-derived`);
      case "INITIAL_EQUITY":
        return fact(key, passport.initial_equity, "currency", `${ACCOUNT} · currency · source-derived`);
      case "BARS_PROCESSED":
        return fact(key, passport.artifact_table_rows.observations, "count", "retained observations · count · source-derived");
      case "OOS_SHARPE": {
        /* D-AN-01: the hero is the all-time OOS Sharpe over the whole scope; the fold mean is the foot. */
        /* enrich_analysis (all time) first; then the v2 block; else the fold mean below. */
        const enriched = enrichedBlock(enrichedOf(evidence));
        const all = enriched?.facts.metrics.sharpe ?? (evidence as Partial<CurrentSourceEvidence>).summary_analytics_v2?.metrics.sharpe ?? null;
        const foldMean = verdictsOk && verdicts.mean_oos_sharpe !== null && verdicts.mean_oos_sharpe !== undefined ? formatRatio(String(verdicts.mean_oos_sharpe)) : null;
        if (all !== null) {
          const origin = all.origin === "ENGINE_DIRECT" ? "engine-direct" : "portal-derived";
          return fact(
            key,
            all.state === "AVAILABLE" ? all.value : null,
            "ratio",
            `OOS · ${origin}${foldMean !== null ? ` · fold mean ${foldMean}` : ""}`,
            { state: all.state === "AVAILABLE" ? "NOT_PUBLISHED" : (all.state as Availability["state"]), reason_code: all.reason_code },
            "OOS Sharpe",
          );
        }
        return fact(key, verdictsOk ? verdicts.mean_oos_sharpe : null, "ratio", "OOS · mean of folds", RETAINED_NO_FIELD, "OOS Sharpe · fold mean");
      }
      case "OOS_SHARPE_DECAY":
        return fact(
          key,
          verdictsOk ? verdicts.mean_decay : null,
          "ratio",
          "OOS · mean of folds",
          RETAINED_NO_FIELD,
          "Sharpe decay · fold mean",
        );
      case "BENCHMARK_RETURN_FRACTION":
        return fact(key, null, "fraction", "retained lane · benchmark", laneAbsence(absences?.benchmark, RETAINED_NO_FIELD));
      case "TRADE_COUNT": {
        /* E11 (audit 04-6): the lane now publishes the run's OOS trade count
           as the sum of its published per-fold counts, under the same basis
           as `mean_*`. The UI does not add anything up — an incomplete sum
           arrives as a typed absence with the fold it is missing. */
        const total = (verdicts as { total_oos_trades?: RetainedTotalTrades } | null)?.total_oos_trades ?? null;
        return fact(
          key,
          verdictsOk && total && total.state === "AVAILABLE" ? total.value : null,
          "count",
          "OOS · sum of folds",
          total
            ? { state: "NOT_PUBLISHED", reason_code: total.reason_code ?? "UI_RETAINED_LANE_HAS_NO_FIELD" }
            : RETAINED_NO_FIELD,
        );
      }
      default:
        return fact(key, null, "fraction", "retained lane · no such field");
    }
  });
}

type TileNote = { text: string; attrs: Record<string, string> };

function RetainedTile({ tile, note }: { tile: RetainedTileFact; /** Another number for the same label, with its scope: a tooltip, never a second figure on screen. */ note?: TileNote }) {
  const raw = tile.value === null ? null : tile.unit === "ratio" ? formatRatio(tile.value) : formatMetric(tile.value, tile.unit);
  const shown = raw === null ? null : raw.replace(/^-/, "−");
  const negative = tile.value !== null && tile.value.trim().startsWith("-");
  const tone =
    tile.value === null || tile.unit === "currency" || tile.unit === "count"
      ? "var(--ink)"
      : tile.key === "MAX_DRAWDOWN_FRACTION" || negative
        ? "var(--bad)"
        : "var(--good)";
  return (
    <div
      className="flex min-h-[90px] min-w-0 flex-col gap-[3px] rounded-[6px] border px-3 py-2"
      data-metric={tile.key}
      data-metric-lane="retained"
      {...note?.attrs}
      title={note?.text}
      aria-label={note !== undefined ? `${tile.label}. ${note.text}` : undefined}
      style={{ borderColor: "var(--line-soft)", background: "var(--paper-raised)" }}
    >
      <span className="text-[10px] font-medium uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
        {tile.label}
      </span>
      {tile.value !== null ? (
        <span
          className="mono text-[22px] font-semibold leading-[28px]"
          style={{ color: tone, fontVariantNumeric: "tabular-nums" }}
          data-metric-value={tile.key}
          data-exact={tile.value}
          title={tile.value}
          onCopy={(event) => {
            event.clipboardData.setData("text/plain", tile.value as string);
            event.preventDefault();
          }}
        >
          {shown ?? tile.value}
        </span>
      ) : (
        <span className="leading-[28px]">
          <Withheld availability={tile.absence ?? RETAINED_NO_FIELD} />
        </span>
      )}
      <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }} data-metric-scope="RETAINED">
        {tile.foot}
      </span>
    </div>
  );
}

/**
 * W3b — the Hub-shaped series links of a retained run: the lane's own derived
 * series where it publishes one, its typed absence where it does not.
 * D-AN-01: no rolling series is linked — the all-time figure reads `summary_analytics_v2`.
 */
export function retainedSeriesLinks(evidence: CurrentSourceEvidence): EvidenceHub["series"] {
  const mapped = (kind: RetainedSeriesKind) => {
    const entry = evidence.series.find((candidate) => candidate.kind === kind);
    return {
      kind,
      availability: entry ? (entry.availability as Availability) : RETAINED_NO_SERIES,
      href: entry?.href ?? null,
    } as unknown as EvidenceHub["series"][number];
  };
  return [
    mapped("MONTHLY_RETURNS"),
    mapped("RETURN_DISTRIBUTION"),
  ];
}

/** The retained kinds a Summary panel reads through the Hub-shaped panel frame. */
export const RETAINED_PANEL_KINDS: readonly RetainedSeriesKind[] = ["MONTHLY_RETURNS", "RETURN_DISTRIBUTION"];

/** A retained series in the Hub series' shape: the value rows are the same types. */
export function asHubSeries(series: CurrentSourceEvidenceSeries): EvidenceSeries {
  return {
    schema_version: "research.evidence-series.v1",
    run_id: series.run_id,
    revision: series.revision,
    etag: series.etag,
    kind: series.kind,
    availability: series.availability,
    source_sample: {
      source_observation_count: series.source_sample.source_observation_count,
      emitted_point_count: series.source_sample.emitted_point_count,
      sampling: series.source_sample.sampling,
      /* F6: the all-time derivation (grain, definition, omitted months) rides along when the lane serves it. */
      ...(series.source_sample.derivation !== undefined ? { derivation: series.source_sample.derivation } : {}),
    },
    values: series.values,
  } as unknown as EvidenceSeries;
}

/** The HiFi behaviour tiles, each an empty cell with its reason (DQ-14). */
const BEHAVIOR_TILES = [
  "beta vs benchmark",
  "corr vs benchmark",
  "skew",
  "excess kurtosis",
  "win rate",
  "avg holding",
  "exposure L/S/F",
  "turnover",
] as const;

const SUMMARY_BEHAVIOR = [
  ["win rate", "win_rate", "fraction"], ["payoff", "payoff_ratio", "ratio"],
  ["avg holding", "average_hold_seconds", "seconds"], ["turnover", "turnover_notional", "currency"],
  ["max consec loss", "max_consecutive_losses", "count"], ["exposure", "exposure_fraction", "fraction"],
] as const;

function InSampleNote({ curve }: { curve: RetainedAnalytics["in_sample_equity"] }) {
  return <p className="mt-2 text-[11px] leading-[1.45]" style={{ color: "var(--ink-soft)" }}
    data-series-authority="EQUITY_IS" data-absence-reason={curve.reason_code ?? undefined} title={curve.source_locator}>
    {curve.state === "AVAILABLE"
      ? `${curve.emitted_point_count} of ${curve.source_observation_count} IS observations · ${humanise(curve.scope)} · ${humanise(curve.sampling)}`
      : <Withheld availability={{ state: curve.state, reason_code: curve.reason_code }} what="IS equity" />}
  </p>;
}

function BehaviorCard({
  retained = null,
  summary = null,
  absent = null,
}: {
  retained?: CurrentSourceEvidence | null;
  summary?: RetainedAnalytics | null;
  /** D-AN-01: the seal has no v2 block — keep only the v1 facts that have a value and say so once. */
  absent?: Availability | null;
}) {
  const benchmark = retained ? ((retained as Partial<CurrentSourceEvidence>).source_absences?.benchmark ?? null) : null;
  const reasonFor = (label: string): Availability =>
    retained === null
      ? { state: "NOT_PUBLISHED", reason_code: "UI_HUB_LANE_HAS_NO_BEHAVIOR_ANALYTIC" }
      : label.includes("benchmark") && benchmark
        ? { state: benchmark.state as Availability["state"], reason_code: benchmark.reason_code ?? null }
        : RETAINED_NO_FIELD;
  // Keep the existing eight-cell frame: the six named source facts and two
  // benchmark cells. Old responders keep their original typed placeholders.
  const labels: readonly string[] = absent
    ? SUMMARY_BEHAVIOR.map(([label]) => label as string).filter((label) => {
        const definition = SUMMARY_BEHAVIOR.find(([name]) => name === label);
        const fact = summary && definition ? summary.behaviour[definition[1]] : null;
        return fact?.state === "AVAILABLE" && fact.value !== null;
      })
    : summary ? [...SUMMARY_BEHAVIOR.map(([label]) => label), "beta vs benchmark", "corr vs benchmark"] : BEHAVIOR_TILES;
  return (
    <section
      className="flex min-w-0 flex-[1_1_340px] flex-col gap-1.5 rounded-[8px] border p-3.5"
      data-gap="behavior-tiles"
      style={{ borderColor: "var(--line)", background: "var(--paper-raised)" }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PanelLabel>behavior</PanelLabel>
        <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
          {absent ? "OOS" : summary ? "segment OOS" : retained ? "retained walk-forward lane" : "segment not published"}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {labels.map((label) => {
          const definition = SUMMARY_BEHAVIOR.find(([name]) => name === label);
          const metric = summary && definition ? summary.behaviour[definition[1]] : null;
          return (
          <span
            key={label}
            className="flex min-w-0 flex-col gap-px rounded-[6px] border px-2.5 py-1.5"
            style={{ borderColor: "var(--line-soft)" }}
            data-behavior-tile={label}
          >
            <span className="text-[9px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
              {label}
            </span>
            {metric?.state === "AVAILABLE" && metric.value !== null ? <span className="mono text-[14px] font-semibold"
              data-exact={metric.value} data-behavior-origin={metric.origin} data-behavior-scope={metric.scope}
              title={`${metric.value} · ${metric.source_locator} · ${metric.origin} · ${metric.scope}`}>
              {formatMetric(metric.value, definition?.[2])?.replace(/^\+/, "") ?? metric.value}
            </span> : <Withheld availability={metric ? { state: metric.state, reason_code: metric.reason_code } : reasonFor(label)} />}
          </span>
        ); })}
      </div>
      {absent ? <AnalyticsAbsentLine availability={absent} /> : null}
    </section>
  );
}

/** Window data binding only: reuse the accepted tiles and lazy chart panels. */
export function RetainedWindowPanel({ evidence, window: active, fold }: {
  evidence: CurrentSourceEvidence; window: "is" | "holdout"; fold: number;
}) {
  const view = evidence.window_views?.[active];
  if (!view || view.kind === "ABSENT") return null;
  if (view.kind === "FOLD_FACTS") {
    // Cursor is a one-based display ordinal, never an engine fold identifier.
    const selected = view.folds.find(row => row.source_ordinal === fold - 1);
    if (!selected) return <p data-window-fold="absent">IS fold not published for this cursor.</p>;
    const sourceMetrics: Pick<RetainedTileFact, "key" | "label" | "unit" | "value">[] = [
      { key: "OOS_SHARPE", label: "IS Sharpe", unit: "ratio", value: selected.is_sharpe },
      { key: "TRADE_COUNT", label: "IS trades (engine)", unit: "count", value: selected.is_trade_count },
      { key: "BARS_PROCESSED", label: "IS training bars", unit: "count", value: selected.observation_count?.toString() ?? null },
    ];
    const metrics = sourceMetrics.map((row): RetainedTileFact => ({ ...row, foot: `IS · ${selected.fold_id} · engine-direct`,
      absence: row.value === null ? { state: "NOT_PUBLISHED", reason_code: "RETAINED_IS_FOLD_METRIC_NOT_PUBLISHED" } : null }));
    return <section className="flex flex-col gap-3.5" data-window-view="is-fold" data-window-fold={fold}
      title={`${selected.source_ref} · raw IS Sharpe ${selected.is_sharpe_raw ?? "not published"} · ${evidence.provenance.retained_import_digest}`}>
      <p className="mono text-[10px]" style={{ color: "var(--ink-soft)" }}>
        IS · fold {fold} ({selected.fold_id}) · {utcZ(selected.start_utc_ms)} to {utcZ(selected.last_bar_utc_ms)} · first/last actual training bar inclusive
      </p>
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
        {metrics.map(tile => <RetainedTile key={tile.key} tile={tile} />)}
      </div>
      <p className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
        Training windows may overlap; these are separate fold facts, not one combined IS account.
      </p>
      <p className="text-[11px]" data-series-absent="EQUITY_IS" data-absence-reason={selected.curve.reason_code}>
        <Withheld availability={{ state: selected.curve.state, reason_code: selected.curve.reason_code }} what="IS account curve" />
      </p>
    </section>;
  }
  const protocol = evidence.protocol_disclosure;
  if (!protocol) return null; // older/incompatible read: never fall back to the OOS curve
  const label = active === "is" ? "IS" : "Holdout";
  const points = protocol.window_series[active], bounds = protocol.windows[active];
  const sampling = protocol.window_series_metadata?.[active];
  return <section className="flex flex-col gap-3.5" data-window-view={active} data-window-source="PROTOCOL_DISCLOSURE"
    title={`${view.source_ref} · ${active} · ${evidence.provenance.retained_import_digest}`}>
    <p className="mono text-[10px]" style={{ color: "var(--ink-soft)" }} data-window-bounds>
      {label} · {utcZ(bounds.start_utc_ms)} to {utcZ(bounds.end_exclusive_utc_ms)} (end exclusive) · {formatMetric(bounds.bar_count, "count")} retained observations
    </p>
    {active === "holdout" ? <p className="text-[11px]" data-independent-holdout>
      Independent Holdout · evaluated after parameter freeze · not used for selection
    </p> : null}
    <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-window-account="equity">
      <figcaption className="mb-3 flex flex-wrap items-baseline gap-2">
        <span className="text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Equity — {label} account</span>
        <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }} data-window-sampling={sampling?.sampling ?? "LEGACY_SAMPLING_NOT_PUBLISHED"}>
          {formatMetric(points.length, "count")} of {formatMetric(bounds.bar_count, "count")} points{sampling?.sampling === "MULTI_SERIES_EXTREMA_V1" ? " · extrema kept" : ""}
        </span>
      </figcaption>
      <ChartFrame height={380}><EquityChart points={points} windowLabel={label} group={`evidence-window-${active}`} /></ChartFrame>
      <p className="mono mt-2 text-[9.5px]" style={{ color: "var(--ink-faint)" }}>source retained current-source · {evidence.provenance.profile_id} · currency · UTC</p>
    </figure>
    <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-window-account="drawdown">
      <figcaption className="mb-3 text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Underwater — {label} drawdown</figcaption>
      <ChartFrame height={180}><DrawdownChart points={points} windowLabel={label} group={`evidence-window-${active}`} /></ChartFrame>
    </figure>
    <p className="text-[11px]" style={{ color: "var(--ink-soft)" }} data-window-metric-policy>
      Retained account observations; sampled display points are not used to calculate Sharpe or other full-population metrics.
    </p>
  </section>;
}

/* ---------------------------------------------------------------------------------------------------------------
 * §44 / WEX — the complete-window analytics of one window (and one Walk-forward fold), exactly as the backend published them.
 * Every figure is a full-population fact (basis ALL_TIME) with its own origin, scope and input digest; the curves are
 * presentation samples and feed nothing. A fact the source did not publish keeps its typed state; nothing is relabelled
 * from another window.
 * ------------------------------------------------------------------------------------------------------------- */

function WindowTile({ row, fact }: { row: MetricRow; fact: ReturnType<typeof factOf> }) {
  const available = factAvailable(fact);
  const text = !available ? null : (factText(fact.value, row.unit) ?? fact.value);
  const negative = available && fact.value.trim().startsWith("-");
  const signedUnit = row.unit === "signed" || row.unit === "ratio";
  const tone = !available || !signedUnit ? "var(--ink)" : row.key === "max_drawdown_fraction" || negative ? "var(--bad)" : "var(--good)";
  return (
    <div
      className="flex min-h-[90px] min-w-0 flex-col gap-[3px] rounded-[6px] border px-3 py-2"
      data-window-metric={row.key}
      data-fact-state={fact.state}
      title={factTitle(row, fact)}
      style={{ borderColor: "var(--line-soft)", background: "var(--paper-raised)" }}
    >
      <span className="text-[10px] font-medium uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>{row.label}</span>
      {available ? (
        <span className="mono text-[22px] font-semibold leading-[28px]" style={{ color: tone, fontVariantNumeric: "tabular-nums" }} data-metric-value={row.key} data-exact={fact.value}>
          {text}
        </span>
      ) : (
        <span className="leading-[28px]"><Withheld availability={{ state: fact.state === "AVAILABLE" ? "NOT_PUBLISHED" : fact.state, reason_code: fact.reason_code }} /></span>
      )}
      <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
        {fact.scope} · {fact.origin === "ENGINE_DIRECT" ? "engine-direct" : "portal-derived"}
      </span>
    </div>
  );
}

function WindowCell({ row, fact }: { row: MetricRow; fact: ReturnType<typeof factOf> }) {
  const available = factAvailable(fact);
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-window-fact={row.key} data-fact-state={fact.state} title={factTitle(row, fact)}>
      <span className="text-[10px]" style={{ color: "var(--ink-faint)" }}>{row.label}</span>
      {available ? (
        <span className="mono text-[13px]" style={{ fontVariantNumeric: "tabular-nums" }} data-exact={fact.value}>{factText(fact.value, row.unit) ?? fact.value}</span>
      ) : (
        <Withheld availability={{ state: fact.state === "AVAILABLE" ? "NOT_PUBLISHED" : fact.state, reason_code: fact.reason_code }} />
      )}
    </div>
  );
}

export function WindowAnalyticsPanel({ page }: { page: WindowExecutionPage }) {
  const analytics = analyticsOf(page);
  if (analytics === null || page.descriptor === null) return null;
  const { descriptor } = page;
  const authority = authorityWords(descriptor.authority);
  const label = windowWords(analytics.window, analytics.fold_id);
  const group = `evidence-window-${analytics.window}-${analytics.fold_id ?? "all"}`;
  const strategy = strategyCurve(analytics);
  const benchmark = benchmarkCurve(analytics);
  const monthly = monthlySeries(analytics);
  const distribution = distributionSeries(analytics);
  const episodes = episodeRows(analytics);
  const exposure = WINDOW_EXPOSURE.map((entry) => ({ entry, fact: factOf(analytics, entry.key) }));
  return (
    <section
      className="flex flex-col gap-3.5"
      data-window-view={analytics.window.toLowerCase()}
      data-window-source="WINDOW_ANALYTICS"
      data-window-fold={analytics.fold_id ?? undefined}
      data-window-authority={descriptor.authority}
      title={`${page.revision ?? "no revision"} · ${descriptor.authority} · input ${analytics.input_digest.slice(0, 12)}`}
    >
      <p className="mono text-[10px]" style={{ color: "var(--ink-soft)" }} data-window-bounds>
        {label} · {utcZ(analytics.start_utc_ms)} to {utcZ(analytics.end_exclusive_utc_ms)} (end exclusive) · {formatMetric(analytics.observation_count, "count")} retained observations · {authority.words}
      </p>
      {authority.caution !== null ? (
        <p className="text-[11px]" style={{ color: "var(--ink-soft)" }} data-window-caution>{authority.caution}</p>
      ) : null}
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(max(150px, calc((100% - 40px) / 6)), 1fr))" }} data-window-metrics>
        {WINDOW_HERO.map((row) => <WindowTile key={row.key} row={row} fact={factOf(analytics, row.key)} />)}
      </div>
      <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-window-account="strategy-benchmark">
        <figcaption className="mb-3 flex flex-wrap items-baseline gap-2">
          <span className="text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Strategy vs benchmark — {label}</span>
          <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }} data-window-sampling={analytics.curves.sampling.method}>{samplingLine(analytics)}</span>
        </figcaption>
        {strategy.length > 0 ? (
          <ChartFrame height={260}><StrategyBenchmarkChart strategy={strategy} benchmark={benchmark} group={group} /></ChartFrame>
        ) : (
          <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what="strategy curve" />
        )}
      </figure>
      <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-window-account="drawdown">
        <figcaption className="mb-3 text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Underwater — {label} drawdown</figcaption>
        {analytics.curves.drawdown_fraction.length > 0 ? (
          <ChartFrame height={180}><DrawdownChart points={underwater(analytics)} group={group} /></ChartFrame>
        ) : (
          <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what="drawdown curve" />
        )}
      </figure>
      <section className="rounded-[8px] border p-4" style={PANEL_STYLE} data-window-behaviour>
        <h3 className="m-0 mb-3 text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Behavior — {label}</h3>
        <div className="grid gap-x-4 gap-y-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
          {WINDOW_BEHAVIOUR.map((row) => <WindowCell key={row.key} row={row} fact={factOf(analytics, row.key)} />)}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2" data-window-exposure>
          {exposure.map(({ entry, fact }) => (
            <WindowCell key={entry.key} row={{ key: entry.key, label: `Exposure · ${entry.label}`, unit: "percent" }} fact={fact} />
          ))}
        </div>
      </section>
      <div className="grid gap-3.5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
        <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-window-panel="monthly">
          <figcaption className="mb-3 text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Monthly returns — {label}</figcaption>
          {monthly !== null ? <MonthlyHeat series={monthly} /> : <Withheld availability={blockAbsence(analytics, "monthly") ?? { state: "NOT_PUBLISHED", reason_code: null }} what="monthly returns" />}
        </figure>
        <figure className="m-0 min-w-0 rounded-[8px] border p-4" style={PANEL_STYLE} data-window-panel="distribution">
          <figcaption className="mb-3 text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Daily return distribution — {label}</figcaption>
          {distribution !== null ? (
            <ChartFrame height={200}><DistributionChart series={distribution} /></ChartFrame>
          ) : (
            <Withheld availability={blockAbsence(analytics, "distribution") ?? { state: "NOT_PUBLISHED", reason_code: null }} what="return distribution" />
          )}
        </figure>
      </div>
      <section className="rounded-[8px] border p-4" style={PANEL_STYLE} data-window-panel="episodes">
        <h3 className="m-0 mb-2 text-[15px]" style={{ fontFamily: "var(--font-display)", color: "var(--ink)" }}>Drawdown episodes — {label}</h3>
        {blockAbsence(analytics, "episodes") !== null ? (
          <Withheld availability={blockAbsence(analytics, "episodes")!} what="drawdown episodes" />
        ) : episodes.rows.length === 0 ? (
          <p className="mono text-[11px]" style={{ color: "var(--ink-soft)" }} data-episodes-total={episodes.total}>No drawdown episode in this window ({episodes.total} of {episodes.total}).</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" data-episodes-total={episodes.total}>
            {episodes.rows.map((episode) => (
              <li key={episode.startMs} className="mono text-[11px]" data-episode={episode.startMs} style={{ fontVariantNumeric: "tabular-nums" }} title={`depth ${episode.depth} · ${episode.durationSeconds} s`}>
                {utcZ(episode.startMs)} → trough {utcZ(episode.troughMs)} · {episode.recoveryMs === null ? "not recovered" : `recovered ${utcZ(episode.recoveryMs)}`} · depth {formatMetric(episode.depth, "fraction")}
              </li>
            ))}
          </ul>
        )}
        {episodes.rows.length > 0 && episodes.total > episodes.rows.length ? (
          <p className="mono mt-2 text-[10px]" style={{ color: "var(--ink-faint)" }}>{episodes.rows.length} of {episodes.total} episodes</p>
        ) : null}
      </section>
      <p className="text-[11px]" style={{ color: "var(--ink-soft)" }} data-window-metric-policy>
        Every figure is computed on the full retained window. The curves are display samples and feed no number. Engine audit, not a broker record.
      </p>
    </section>
  );
}

function SummaryTab({
  hub,
  runId,
  cursor,
  evidenceWindow,
  onWindow,
  onFold,
  series,
  ensureSeries,
  passport,
  ensurePassport,
  retainedSeries,
  ensureRetainedSeries,
  retainedKinds,
  ensureRetainedKind,
  windowAnalytics,
}: {
  windowAnalytics: WindowAnalyticsController;
  hub: EvidenceHub;
  runId: string;
  cursor: EvidenceCursor;
  evidenceWindow: EvidenceWindow;
  onWindow: (next: EvidenceWindow) => void;
  onFold: (fold: number) => void;
  series: ReadonlyMap<SeriesKind, SeriesSlot>;
  ensureSeries: (kind: SeriesKind) => void;
  passport: PassportSlot;
  ensurePassport: () => void;
  retainedSeries: RetainedSeriesSlot;
  ensureRetainedSeries: () => void;
  retainedKinds: ReadonlyMap<RetainedSeriesKind, RetainedSeriesSlot>;
  ensureRetainedKind: (kind: RetainedSeriesKind) => void;
}) {
  /* W3: a sealed retained WFO run answers the equity, underwater and verdict
     panels from its retained lane; every other run keeps the Hub's. */
  const retained = passport.state === "ready" ? passport.evidence : null;
  const summary = retained ? retained.summary_analytics ?? null : hub.summary_analytics ?? null;
  /* Optional: a pre-W3 responder sends the passport without these blocks. */
  const verdicts = (retained as Partial<CurrentSourceEvidence> | null)?.fold_verdicts ?? null;
  const boundaries: FoldBoundary[] = verdicts
    ? [...verdicts.rows]
        .sort((left, right) => left.source_ordinal - right.source_ordinal)
        .filter((row) => row.test_start_utc_ms !== null)
        .map((row) => ({ at_utc_ms: row.test_start_utc_ms as number, label: foldId(row.source_ordinal + 1) }))
    : [];
  /* W3b: on a retained run the Hub's series links and slots are the lane's —
     the Hub answers this run with its own NOT_PUBLISHED, which describes the
     P04 hub, not the run. The panels keep their frames; only the source moves. */
  const laneHub: EvidenceHub = retained ? { ...hub, series: retainedSeriesLinks(retained) } : hub;
  const laneSeries: ReadonlyMap<SeriesKind, SeriesSlot> = retained
    ? new Map(
        RETAINED_PANEL_KINDS.flatMap((kind): [SeriesKind, SeriesSlot][] => {
          const slot = retainedKinds.get(kind);
          if (slot === undefined) return [];
          const mapped: SeriesSlot =
            slot.state === "ready" ? { state: "ready", series: asHubSeries(slot.series) } : (slot as SeriesSlot);
          return [[kind as SeriesKind, mapped]];
        }),
      )
    : series;
  const laneEnsure = useCallback(
    (kind: SeriesKind) => {
      if (retained === null) {
        ensureSeries(kind);
        return;
      }
      if ((RETAINED_PANEL_KINDS as readonly string[]).includes(kind)) ensureRetainedKind(kind as RetainedSeriesKind);
    },
    [retained, ensureSeries, ensureRetainedKind],
  );
  /* enrich_analysis: the all-time block, read once per response and already guarded (basis, rolling, shape).
     A panel it can fill is drawn from it; every other panel keeps today's source and its typed absence. */
  const enrichedRead = enrichedOf(retained ?? hub);
  const enriched = enrichedBlock(enrichedRead);
  /* B7: the served reason there is no block (null when the field is not served or a block is present). */
  const enrichedAbsentCode = enrichedAbsenceOf(retained ?? hub);
  /* QA S04-I3: the sealed claim says the Delta WFO profile has no holdout (NOT_APPLICABLE, with its code); the
     analytics block's blanket NOT_PUBLISHED is the weaker answer. The claim's own typed state wins for the holdout window. */
  const claimHoldout = (retained as Partial<CurrentSourceEvidence> | null)?.claim?.holdout ?? null;
  const legacyWindows: EnrichedAnalysis["windows"] | null =
    enriched === null
      ? null
      : claimHoldout !== null && claimHoldout.state === "NOT_APPLICABLE"
        ? { ...enriched.windows, holdout: { ...enriched.windows.holdout, state: "NOT_APPLICABLE", reason_code: claimHoldout.reason_code } as EnrichedAnalysis["windows"]["holdout"] }
        : enriched.windows;
  // Completed recipe read-side truth wins over the immutable generic enrichment.
  const views = retained?.window_views;
  const windowsShown = views ? { ...(legacyWindows ?? { oos: { state: "AVAILABLE" as const, reason_code: null } }),
    is: { state: views.is.state, reason_code: views.is.reason_code },
    holdout: { state: views.holdout.state, reason_code: views.holdout.reason_code },
  } : legacyWindows;
  const enrichedSeries = new Map<SeriesKind, EvidenceSeries>();
  const enrichedAbsent = new Map<SeriesKind, Availability>();
  if (enriched !== null) {
    const monthly = enrichedMonthly(enriched);
    const distribution = enrichedDistribution(enriched);
    if (monthly !== null) enrichedSeries.set("MONTHLY_RETURNS", monthly);
    if (distribution !== null) enrichedSeries.set("RETURN_DISTRIBUTION", distribution);
    /* A block the service served without values answers with ITS typed absence and reason, not another route's. */
    for (const kind of ["MONTHLY_RETURNS", "RETURN_DISTRIBUTION"] as const) {
      const absence = enrichedAbsence(enriched, kind);
      if (absence !== null) enrichedAbsent.set(kind, absence as Availability);
    }
  }
  /* F6: `summary_analytics_v2.distributions` answers before the series endpoint, after enrich_analysis. AVAILABLE draws
     the same panels; NOT_APPLICABLE is the typed absence with the server's reason code (no request is made). */
  const companionSeries = new Map<SeriesKind, EvidenceSeries>();
  const companionAbsent = new Map<SeriesKind, Availability>();
  for (const kind of ["MONTHLY_RETURNS", "RETURN_DISTRIBUTION"] as const) {
    if (enrichedSeries.has(kind) || enrichedAbsent.has(kind) || retained === null) continue;
    const read = companionRead(v2Of(retained, hub), kind, runId);
    if (read?.kind === "series") companionSeries.set(kind, read.series);
    else if (read?.kind === "absent") companionAbsent.set(kind, { state: read.state, reason_code: read.reason_code } as Availability);
  }
  const linkFor = (kind: SeriesKind) =>
    enrichedSeries.has(kind) || companionSeries.has(kind)
      ? ({ kind, availability: { state: "AVAILABLE", reason_code: null }, href: null } as unknown as EvidenceHub["series"][number])
      : enrichedAbsent.has(kind) || companionAbsent.has(kind)
        ? ({ kind, availability: enrichedAbsent.get(kind) ?? companionAbsent.get(kind), href: null } as unknown as EvidenceHub["series"][number])
        : laneHub.series.find((entry) => entry.kind === kind);
  const slotFor = (kind: SeriesKind): SeriesSlot | undefined => {
    const fromBlock = enrichedSeries.get(kind) ?? companionSeries.get(kind);
    return fromBlock ? { state: "ready", series: fromBlock } : laneSeries.get(kind);
  };
  const needFor = (kind: SeriesKind) => {
    if (!enrichedSeries.has(kind) && !enrichedAbsent.has(kind) && !companionSeries.has(kind) && !companionAbsent.has(kind)) laneEnsure(kind);
  };
  const allTimeTitle = (kind: SeriesKind, derivedWords: string, legacyWords: string) => (loaded: EvidenceSeries | null) =>
    enrichedSeries.has(kind) || (loaded !== null && derivationOf(loaded) !== null) ? derivedWords : legacyWords;
  const underwater = enriched !== null ? underwaterPoints(enriched) : null;
  /* The deepest drawdown episode the service published, shaded on the equity, underwater and curve charts. */
  const deepest = enriched !== null && enriched.drawdown_episodes.state === "AVAILABLE" ? deepestSpan(enriched.drawdown_episodes.values) : null;
  const bands = windowBands(legacyWindows);
  const isRead = enriched !== null ? readIsFacts(enriched) : null;
  /* W4B: "Trade count" is one label with one number. The engine's own count (a different scope, and not an audited
     fill count) is a tooltip on that tile, never a second figure beside it. */
  const engineTrades = summary?.total_trade_count ?? null;
  const engineTradesNote: TileNote | undefined =
    engineTrades !== null && engineTrades.state === "AVAILABLE" && engineTrades.value !== null
      ? {
          text: `Engine trades ${formatMetric(engineTrades.value, "count") ?? engineTrades.value} — ${engineTrades.scope} · ${engineTrades.source_locator}. Not an audited fill count or the per-fold OOS trade total.`,
          attrs: { "data-summary-trade-count": "", "data-trade-scope": engineTrades.scope, "data-engine-trades": engineTrades.value },
        }
      : undefined;
  const performance = hub.oos_performance ?? null;
  /* D-AN-01: all-time analytics. With a v2 block (or on a retained run, where the rest is one absence
     line) the headline is the HiFi's five hero tiles; the other numbers are in the Behavior block. */
  const v2 = enriched !== null ? enrichedAsCore(enriched) : v2Of(retained, hub);
  const heroOnly = v2 !== null || retained !== null;
  const tileKeys = heroOnly ? TILE_ORDER.slice(0, HERO_TILES) : TILE_ORDER;
  /* One grid, HiFi row first. A registry-v3 key appears only when the Hub
     sends the block (an older responder does not); a v2 key only when sent. */
  const tiles = retained
    ? retainedTiles(retained).map((tile) => <RetainedTile key={tile.key} tile={tile} note={tile.key === "TRADE_COUNT" ? engineTradesNote : undefined} />)
    : tileKeys.flatMap((key): ReactNode[] => {
        /* D-AN-01: the hero Sharpe is the all-time one. When the Hub publishes it (enrich_analysis, else its v2
           block) the tile shows it; the Hub's own per-registry metric may be NOT_PUBLISHED while the same
           page's benchmark cells already show the number. */
        if (key === "OOS_SHARPE") {
          const all = enriched?.facts.metrics.sharpe ?? v2?.metrics.sharpe ?? null;
          if (all !== null && all.state === "AVAILABLE" && all.value !== null) {
            const origin = all.origin === "ENGINE_DIRECT" ? "engine-direct" : "portal-derived";
            return [<RetainedTile key={key} tile={{ key, label: "OOS Sharpe", value: String(all.value), unit: "ratio", foot: `OOS · ${origin}`, absence: null }} />];
          }
        }
        const hubMetric = hub.metrics.find((metric) => metric.key === key);
        if (hubMetric) return [<MetricTile key={key} metric={hubMetric} note={key === "TRADE_COUNT" ? engineTradesNote : undefined} />];
        const v3 = performance?.metrics.find((metric) => metric.key === key);
        return v3 && performance ? [<PerformanceTile key={key} metric={v3} block={performance} />] : [];
      });
  /* A v2 key this screen does not order still gets its tile, after the rest. */
  const unordered = retained || heroOnly
    ? []
    : hub.metrics
        .filter((metric) => !TILE_ORDER.includes(metric.key))
        .map((metric) => <MetricTile key={metric.key} metric={metric} />);
  const passportSkip = passportSkipOf(hub);
  const scopeLabel = enriched?.scope.window === "FULL_SAMPLE"
    || views?.is.reason_code === "FULL_SAMPLE_HAS_NO_SEPARATE_TRAINING_WINDOW"
    || (retained as Partial<CurrentSourceEvidence> | null)?.claim?.validation_claim?.value === "none_full_sample_calibration"
    ? "full sample"
    : "OOS";
  const monthlyPanel = (
    <SeriesPanel
      kind="MONTHLY_RETURNS"
      variant="card"
      title={allTimeTitle("MONTHLY_RETURNS", `monthly returns — ${scopeLabel}`, "monthly returns — stitched OOS")}
      className={enriched !== null ? "" : "flex-[1.3_1_460px]"}
      link={linkFor("MONTHLY_RETURNS")}
      slot={slotFor("MONTHLY_RETURNS")}
      onNeeded={needFor}
      chip={enriched !== null && enrichedSeries.has("MONTHLY_RETURNS") ? <EnrichedChip block={enriched} extra={`${enriched.monthly_returns.origin.toLowerCase().replace(/_/g, "-")}${enriched.monthly_returns.includes_partial_months ? " · partial months hatched" : ""}`} /> : undefined}
      emptyReason="no calendar month was published for this run — the source emitted 0 monthly values, so no cell is drawn. A month is never reduced from the equity series here."
      footnote="monthly return, % · tint = magnitude"
    >
      {(loaded) => <MonthlyHeat series={loaded} />}
    </SeriesPanel>
  );

  const isFullSample =
    enriched?.scope.window === "FULL_SAMPLE"
    || views?.is.reason_code === "FULL_SAMPLE_HAS_NO_SEPARATE_TRAINING_WINDOW"
    || (retained as Partial<CurrentSourceEvidence> | null)?.claim?.validation_claim?.value === "none_full_sample_calibration";
  const effectiveWindow: EvidenceWindow = isFullSample ? "oos" : evidenceWindow;
  const unifiedTitle = isFullSample
    ? "Equity — Full Sample (All Bars)"
    : bands.length > 1
      ? "Equity — Unified Account (IS / OOS / Holdout)"
      : verdicts && verdicts.rows.length > 1
        ? `Equity — Stitched WFO Account (${verdicts.rows.length} folds)`
        : undefined;

  /* §44: the completed window the reader opened. OOS keeps the Hub/lane path above; IS and Holdout (and a Walk-forward fold's IS) read the
     complete-window analytics, asked only once the lane (and so the protocol) is known. */
  const foldRows = retained !== null && (retained as Partial<CurrentSourceEvidence>).protocol_disclosure === undefined ? (verdicts?.rows ?? null) : null;
  const windowScope = windowScopeFor({ window: effectiveWindow, walkForwardFolds: foldRows, cursorFold: cursor.fold });
  const windowScopeKey = windowScope === null ? "" : `${windowScope.window}|${windowScope.foldId ?? ""}`;
  const laneKnown = passport.state !== "idle" && passport.state !== "loading";
  useEffect(() => {
    if (windowScope !== null && laneKnown) windowAnalytics.ensure(windowScope);
  }, [windowScopeKey, laneKnown, windowAnalytics.ensure]); // eslint-disable-line react-hooks/exhaustive-deps
  const completeWindow = completeWindowOf(windowAnalytics.slot(windowScope));
  const legacyHasWindow = effectiveWindow !== "oos" && ((retained !== null && views?.[effectiveWindow].state === "AVAILABLE") || (effectiveWindow === "is" && isRead !== null && isRead.kind !== "absent"));
  const windowSource = effectiveWindow === "oos" ? "legacy" : windowSourceOf(completeWindow, legacyHasWindow);

  return (
    <section data-screen-label="Summary" className="flex flex-col gap-3.5">
      <WindowSwitcher window={effectiveWindow} onWindow={onWindow} windows={windowsShown} isFullSample={isFullSample} hasUnifiedBands={bands.length > 1} />
      {completeWindow !== null && completeWindow.kind === "ready" && windowSource === "analytics" ? (
        <WindowAnalyticsPanel page={completeWindow.page} />
      ) : completeWindow !== null && completeWindow.kind === "absent" && windowSource === "absence" && effectiveWindow !== "oos" ? (
        <WindowAbsent window={effectiveWindow} runId={runId} cursor={cursor} availability={{ state: completeWindow.absence.state, reason_code: completeWindow.absence.reasonCode }} />
      ) : effectiveWindow !== "oos" && retained && views?.[effectiveWindow].state === "AVAILABLE" ? (
        <>
          {windowSource === "legacy-with-note" && completeWindow !== null && completeWindow.kind === "absent" ? (
            <p className="mono text-[10px]" data-complete-window-absent={completeWindow.absence.reasonCode ?? completeWindow.absence.state}>
              <Withheld availability={{ state: completeWindow.absence.state, reason_code: completeWindow.absence.reasonCode }} what="Complete-window analytics" />
            </p>
          ) : null}
          <RetainedWindowPanel evidence={retained} window={effectiveWindow} fold={cursor.fold} />
        </>
      ) : effectiveWindow === "is" && isRead !== null && isRead.kind !== "absent" ? (
        <IsWindowPanel read={isRead} />
      ) : effectiveWindow !== "oos" ? (
        <WindowAbsent
          window={effectiveWindow}
          runId={runId}
          cursor={cursor}
          availability={
            windowsShown !== null && windowsShown[effectiveWindow].state !== "AVAILABLE"
              ? { state: windowsShown[effectiveWindow].state as Availability["state"], reason_code: windowsShown[effectiveWindow].reason_code }
              : windowsShown === null && effectiveWindow === "holdout" && claimHoldout !== null && claimHoldout.state === "NOT_APPLICABLE"
                ? { state: "NOT_APPLICABLE", reason_code: claimHoldout.reason_code }
                : undefined
          }
        />
      ) : null}
      <EnrichedRefusedLine read={enrichedRead} />
      {enrichedAbsentCode !== null ? <EnrichedAbsenceLine code={enrichedAbsentCode} /> : null}
      <NativeExecutionPanel native={hub.core.native_execution} />

      {/* Every block below describes the unified/OOS or full-sample window. It stays mounted (its charts
          are not rebuilt) and is hidden while another window is chosen. */}
      <div className="flex flex-col gap-3.5" data-window-body={effectiveWindow} style={effectiveWindow === "oos" ? undefined : { display: "none" }}>
      {/* HiFi: five tiles to a row, never narrower than 150px. */}
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(max(150px, calc((100% - 32px) / 5)), 1fr))" }}
        data-metrics
      >
        {tiles}
        {unordered}
        {/* B8: served IS facts sit beside the OOS tiles under their own IS label; absent adds nothing. */}
        {isRead !== null ? isTiles(isRead) : null}
      </div>

      {retained ? (
        <RetainedEquityPanels
          slot={retainedSeries}
          onNeeded={ensureRetainedSeries}
          boundaries={boundaries}
          inSampleAbsence={laneAbsence(
            summary?.in_sample_equity ?? (retained as Partial<CurrentSourceEvidence> | null)?.source_absences?.in_sample_account,
            RETAINED_NO_SERIES,
          )}
          inSample={summary?.in_sample_equity}
          title={unifiedTitle}
          windowLabel={isFullSample ? "Full Sample" : bands.length > 1 ? "All" : undefined}
          windowBands={isFullSample ? undefined : bands}
          isFullSample={isFullSample}
        />
      ) : null}

      {retained ? null : (
      <>
      <SeriesPanel
        kind="EQUITY_OOS"
        title="Equity — stitched OOS account"
        link={linkFor("EQUITY_OOS")}
        slot={series.get("EQUITY_OOS")}
        onNeeded={ensureSeries}
        emptyReason="the source published this series with no points, so no curve is drawn."
        footer={(loaded) => (
          <>
            <ProvenanceRow hub={hub} series={loaded} kind="EQUITY_OOS" />
            {summary ? <InSampleNote curve={summary.in_sample_equity} /> : null}
            {hub.warnings.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-0.5" data-warnings>
                {hub.warnings.map((warning) => (
                  <li
                    key={warning.definition_id}
                    data-warning={warning.definition_id}
                    data-warning-state={warning.state}
                    title={warning.reason_code ?? undefined}
                    className="text-[12px] leading-[1.4]"
                    style={{ color: warning.state === "ACTIVE" ? "var(--accent-2)" : "var(--ink-faint)" }}
                  >
                    {warning.copy}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      >
        {(loaded) => (
          <ChartFrame height={380}>
            <EquityChart series={loaded} span={deepest} inSample={summary?.in_sample_equity.state === "AVAILABLE" ? summary.in_sample_equity.points : undefined} />
          </ChartFrame>
        )}
      </SeriesPanel>

      <SeriesPanel
        kind="EQUITY_OOS"
        title="Underwater — drawdown derived from equity"
        link={linkFor("EQUITY_OOS")}
        slot={series.get("EQUITY_OOS")}
        onNeeded={ensureSeries}
        emptyReason="the source published this series with no points, so no drawdown is drawn."
        footnote={<span data-fold-boundaries>fold starts — not published</span>}
      >
        {(loaded) => (
          <ChartFrame height={180}>
            <DrawdownChart series={loaded} span={deepest} />
          </ChartFrame>
        )}
      </SeriesPanel>
      </>
      )}

      {verdicts ? (
        <RetainedVerdictTable verdicts={verdicts} runId={runId} cursor={cursor} onFold={onFold} />
      ) : (
        <VerdictTable hub={hub} />
      )}

      <div className="flex flex-wrap items-start gap-3.5">
        {v2 ? (
          <StrategyBenchmarkFigure
            v2={v2}
            chip={enriched !== null ? <EnrichedChip block={enriched} extra={`curves ${enriched.curves.sampling.method} · ${formatMetric(enriched.curves.sampling.emitted_point_count, "count")} of ${formatMetric(enriched.curves.sampling.source_observation_count, "count")} observations, extrema kept`} /> : undefined}
            chart={
              <ChartFrame height={230}>
                <StrategyBenchmarkChart strategy={v2.strategy_curve} benchmark={v2.benchmark_curve} span={deepest} bands={bands} />
              </ChartFrame>
            }
            underwater={
              underwater !== null && v2.strategy_curve.length > 0 ? (
                <div className="mt-2" data-underwater-strip title="Drawdown from the running peak, all time. Same curve sample as the lines above.">
                  <ChartFrame height={132}>
                    <UnderwaterStrip points={underwater} height={132} chart="underwater-strip" span={deepest} group="evidence-curves" />
                  </ChartFrame>
                </div>
              ) : undefined
            }
          />
        ) : null}
        <SeriesPanel
          kind="RETURN_DISTRIBUTION"
          title={allTimeTitle("RETURN_DISTRIBUTION", `Return distribution — ${scopeLabel}`, "Return distribution — stitched OOS")}
          className="flex-[1_1_380px]"
          link={linkFor("RETURN_DISTRIBUTION")}
          slot={slotFor("RETURN_DISTRIBUTION")}
          onNeeded={needFor}
          chip={enriched !== null && enrichedSeries.has("RETURN_DISTRIBUTION") ? <EnrichedChip block={enriched} extra={`${enriched.return_distribution.sampling} · ${enriched.return_distribution.bucket_basis} · ${formatMetric(enriched.return_distribution.observation_count, "count")} observations`} /> : undefined}
          emptyReason="the source published no histogram bucket for this run, so no bar is drawn."
        >
          {(loaded) => (
            <ChartFrame height={230}>
              <DistributionChart series={loaded} block={enriched !== null && enrichedSeries.has("RETURN_DISTRIBUTION") ? enriched : null} />
            </ChartFrame>
          )}
        </SeriesPanel>
      </div>

      <div className="flex flex-wrap items-start gap-3.5" data-monthly-row>
        {/* enrich_analysis: the episodes card stacks under the monthly strip, filling the column the short strip leaves. */}
        {enriched !== null ? <div className="flex min-w-0 flex-[1.3_1_460px] flex-col gap-3.5" data-monthly-column>{monthlyPanel}<DrawdownEpisodes block={enriched} limit={3} /></div> : monthlyPanel}
        {v2 ? <BehaviorV2 v2={v2} chip={enriched !== null ? `portal-derived · ${enriched.scope.window}` : undefined} /> : <BehaviorCard retained={retained} summary={summary} absent={retained ? v2Absence(retained) : null} />}
      </div>

      <PassportPanel slot={passport} onNeeded={ensurePassport} skip={passportSkip} />
      <Suspense fallback={null}>
        <InstitutionalEvidenceSuite
          input={(() => {
            const hubEqSlot = laneSeries.get("EQUITY_OOS");
            const eqRaw: EquityPoint[] =
              retainedSeries.state === "ready"
                ? (retainedSeries.series.values as EquityPoint[])
                : hubEqSlot?.state === "ready"
                  ? (hubEqSlot.series.values as EquityPoint[])
                  : [];
            const equityPoints = eqRaw
              .map((pt) => ({ tsMs: pt.at_utc_ms, equity: Number(pt.equity) }))
              .filter((pt) => Number.isFinite(pt.tsMs) && Number.isFinite(pt.equity) && pt.equity > 0);
            const benchmarkPoints = (v2?.benchmark_curve ?? [])
              .map((pt) => ({ tsMs: pt.at_utc_ms, equity: Number(pt.value) }))
              .filter((pt) => Number.isFinite(pt.tsMs) && Number.isFinite(pt.equity) && pt.equity > 0);
            const declFact = hub.run_declaration;
            const declaredParams =
              declFact && declFact.state === "AVAILABLE" && declFact.declaration
                ? (declFact.declaration.parameter_space as Record<string, unknown>)
                : null;
            const protocolDisclosure = (retained as Partial<CurrentSourceEvidence> | null)?.protocol_disclosure;
            const declRecord = declFact && declFact.state === "AVAILABLE" && declFact.declaration
              ? (declFact.declaration as unknown as Record<string, unknown>)
              : null;
            const rawAdapter =
              retained?.provenance?.source_adapter_id
              ?? retained?.provenance?.profile_id
              ?? hub.core.source_adapter_id
              ?? null;
            const tfRaw = String(declRecord?.timeframe ?? hub.core.data.timeframe ?? "").trim().toLowerCase();
            const tfNum = parseFloat(tfRaw);
            const barHours = Number.isFinite(tfNum) && tfNum > 0
              ? (tfRaw.endsWith("m") ? tfNum / 60 : tfRaw.endsWith("d") ? tfNum * 24 : tfRaw.endsWith("w") ? tfNum * 168 : tfNum)
              : undefined;
            return {
              equityPoints,
              benchmarkPoints,
              barHours,
              protocol: protocolDisclosure?.protocol ?? (verdicts && verdicts.rows.length > 1 ? "advanced" : "three_window_decay"),
              optimizationMode: protocolDisclosure?.engine_operation ?? rawAdapter ?? null,
              executionRoute: declRecord?.execution_route
                ? String(declRecord.execution_route)
                : rawAdapter?.includes("pct-equity") || rawAdapter?.includes("pct_equity")
                  ? "pct_equity"
                  : null,
              optimizationConfig: (declRecord?.optimization_config as Record<string, unknown> | undefined) ?? null,
              declaredParams,
              engineVersion: retained?.provenance?.engine_version ?? hub.core.engine_version ?? null,
              freezeDigest: retained?.provenance?.source_transform_digest ?? hub.core.source_transform_digest ?? null,
            };
          })()}
          bands={bands?.map((b) => ({ label: b.label, startMs: b.start_ms, endMs: b.end_ms }))}
        />
      </Suspense>
      </div>
    </section>
  );
}

/** The HiFi's two gated hooks under NEXT, disabled with SOON. */
function SoonHook({ label, hint, children }: { label: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="no-print flex flex-wrap items-center gap-3" data-soon-hook={label} title={hint}>
      <button
        type="button"
        disabled
        aria-disabled="true"
        className="mono rounded-[6px] border px-4 py-2 text-[11px] font-semibold uppercase tracking-[.05em]"
        style={{ borderColor: "var(--viz-legend-inactive)", background: "var(--paper-sunken)", color: "var(--ink-faint)", cursor: "not-allowed" }}
      >
        {label}
      </button>
      <span
        className="mono rounded-[3px] border border-dashed px-[5px] py-px text-[9px] font-semibold"
        style={{ borderColor: "var(--ink-faint)", color: "var(--ink-faint)" }}
      >
        soon
      </span>
      {children ? (
        <span className="text-[11.5px]" style={{ color: "var(--ink-soft)" }}>
          {children}
        </span>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------- S5 claim · HiFi tables */

/** The HiFi table-card chrome: a 6px card, a header strip, then the body. */
function TableCard({
  title,
  meta,
  children,
  footer,
  ...rest
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
} & Record<string, unknown>) {
  return (
    <section className="min-w-0 overflow-x-auto rounded-[6px] border" style={{ ...PANEL_STYLE, boxShadow: "none" }} {...rest}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-3 py-2" style={{ borderColor: "var(--line)" }}>
        <PanelLabel>{title}</PanelLabel>
        {meta ? (
          <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }}>
            {meta}
          </span>
        ) : null}
      </div>
      {children}
      {footer}
    </section>
  );
}

const TH = "border-b px-3 py-2 text-left text-[10px] font-medium uppercase tracking-[.07em]";
const TH_STYLE = { borderColor: "var(--line)", color: "var(--ink-faint)" } as const;

/**
 * The HiFi certification table. The engine publishes the certificate it
 * issued, never the per-stage caps behind it, so the table keeps its header
 * and says so in one row; the resulting level is the served certificate.
 */
function CertificationTable({ certificate }: { certificate: EvidenceHub["claim"]["methodology_certificate"] }) {
  const issued = certificate.state === "ISSUED" && certificate.grade !== null;
  return (
    <TableCard
      title="certification"
      data-cert-table
      style={{ ...PANEL_STYLE, boxShadow: "none", flex: "1.4 1 0", minWidth: "min(460px, 100%)" }}
      footer={
        <div
          className="flex flex-wrap items-center gap-2.5 border-t px-3 py-2"
          style={{ borderColor: "var(--line)", background: "var(--paper-sunken)" }}
          data-cert-level={issued ? certificate.grade ?? undefined : certificate.state}
        >
          <span className="text-[10px] font-medium uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
            resulting level
          </span>
          {issued ? (
            <span
              className="mono rounded-[3px] border px-2 text-[13px] font-bold"
              title={CERT_TOOLTIP}
              style={{ color: "var(--role-holdout)", borderColor: "var(--role-holdout)", background: "var(--accent-2-soft)" }}
            >
              {certificate.grade}
            </span>
          ) : certificate.state === "NOT_ISSUED" ? (
            <span className="mono text-[11px] font-semibold" style={{ color: "var(--ink-soft)" }} title={certificate.reason_code ?? undefined} data-reason-code={certificate.reason_code ?? undefined}>
              not issued
            </span>
          ) : (
            <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: certificate.reason_code }} />
          )}
          <span
            className="text-[11px]"
            style={{ color: "var(--ink-soft)" }}
            title={`${CERT_TOOLTIP} — the rule is the engine's, never applied here`}
            data-cert-binding
          >
            binding — not published
          </span>
        </div>
      }
    >
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr>
            <th className={TH} style={TH_STYLE}>stage</th>
            <th className={TH} style={TH_STYLE}>condition observed</th>
            <th className={TH} style={TH_STYLE}>cap</th>
          </tr>
        </thead>
        <tbody>
          <tr data-cert-caps="NOT_PUBLISHED">
            <td className="px-3 py-[7px] text-[11px] leading-[1.5]" colSpan={3} style={{ color: "var(--ink-soft)" }}>
              <span title="The engine publishes the certificate it issued, not the caps behind it.">
                <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what="per-stage caps" />
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </TableCard>
  );
}

type RetainedClaimStrip = CurrentSourceClaimStrip;

/**
 * F1 (FG 04-F): why a retained-lane fact is missing from the Claim tab — the
 * lane is still being read, was not read, or answered "not applicable" for
 * this run. `null` means the lane answered and the fact itself is absent.
 */
type LaneGap = { phase: "loading" | "not-read" } | { availability: Availability } | null;

function laneGapOf(passport: PassportSlot): LaneGap {
  if (passport.state === "loading") return { phase: "loading" };
  if (passport.state === "idle" || passport.state === "refused") return { phase: "not-read" };
  if (passport.state === "not-applicable") return { availability: passport.answer.availability as Availability };
  return null;
}

/** One served claim fact, verbatim, or its typed absence. */
function FactCell({ fact, label, gap = null }: { fact: CurrentSourceClaimFact | null; label: string; gap?: LaneGap }) {
  if (fact === null && gap !== null) {
    if ("phase" in gap) return <NotRead phase={gap.phase} what={label} />;
    /* QA S04-U9: the lane being "not applicable" is a fact about the lane, not about this claim fact. The
       header's claim strip says `not published` for the same fact; the table says the same word. */
    if (gap.availability.state === "NOT_APPLICABLE") {
      return <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what={label} />;
    }
    return <Withheld availability={gap.availability} what={label} />;
  }
  if (fact === null) return <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what={label} />;
  if (fact.value === null) {
    const availability = (fact.availability.state === "AVAILABLE"
      ? { state: fact.state, reason_code: fact.reason_code }
      : fact.availability) as Availability;
    return <Withheld availability={availability} what={label} />;
  }
  return (
    <span className="mono whitespace-nowrap" title={`QuantBT ${fact.source_key} · ${label} ${String(fact.value)}`} data-window-fact={label}>
      {humanise(label)} {humanise(String(fact.value))}
    </span>
  );
}

/**
 * The HiFi window table, filled only from facts a read on this screen
 * publishes: the retained claim strip (validation claim, OOS use, holdout),
 * the hub's fold navigation and the progress read's denied artifacts. A
 * window no read describes keeps its row with a typed absence — the HiFi's
 * card counts are never invented.
 */
function WindowDisclosureTable({
  hub,
  retainedClaim,
  runIdentity,
  gap = null,
}: {
  hub: EvidenceHub;
  retainedClaim: RetainedClaimStrip | null;
  runIdentity: RunIdentitySlot;
  gap?: LaneGap;
}) {
  const navigation = hub.core.fold_navigation;
  const folds =
    navigation && navigation.availability.state === "AVAILABLE" && navigation.published_fold_count !== null
      ? `${navigation.observed_folds.length}/${navigation.published_fold_count} folds`
      : null;
  const read = runIdentity.state === "ready" ? runIdentity.identity.progress : null;
  const denied = read?.denied_artifacts ?? null;
  const cell = "px-3 py-[7px] align-baseline";
  const none = (what?: string) => <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: null }} what={what} />;
  /* CG-FG-S04-07: the P08 per-fold bar counts, as the Hub published them. Sums may overlap (tooltip). */
  const disclosure = hub.core.window_disclosure ?? null;
  const barsTitle = disclosure?.availability.state === "AVAILABLE"
    ? [
        "Sum of the fold windows — windows may overlap, so this is not a count of distinct bars.",
        ...disclosure.folds.map((fold) => `fold ${fold.fold}: IS ${fold.is_bars} · OOS ${fold.oos_bars}`),
      ].join("\n")
    : undefined;
  const bars = (value: number | null | undefined) =>
    disclosure === null ? none() : disclosure.availability.state === "AVAILABLE" && value !== null && value !== undefined ? (
      <span data-window-bars title={barsTitle}>Σ {formatMetric(value, "count")} bars</span>
    ) : (
      <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: disclosure.availability.reason_code }} what="bars" />
    );
  const rows: { key: string; tone: string; who: ReactNode; count: ReactNode }[] = [
    { key: "IS", tone: "var(--ink-mute)", who: none("read permission, card count"), count: bars(disclosure?.is_bars) },
    {
      key: "OOS",
      tone: "var(--role-oos)",
      who: (
        <span className="flex flex-wrap gap-x-2.5 gap-y-0.5">
          <span title={WINDOW_DISCLOSURE_RULE}>{WINDOW_DISCLOSURE}</span>
          <FactCell fact={retainedClaim?.validation_claim ?? null} label="validation_claim" gap={gap} />
          <FactCell fact={retainedClaim?.oos_used_for_selection ?? null} label="oos_used_for_selection" gap={gap} />
        </span>
      ),
      count: (
        <span className="inline-flex flex-wrap justify-end gap-x-2">
          {folds ?? <Withheld availability={navigation?.availability ?? { state: "NOT_PUBLISHED", reason_code: null }} />}
          {disclosure !== null ? bars(disclosure.oos_bars) : null}
        </span>
      ),
    },
    {
      key: "Holdout",
      tone: "var(--role-holdout)",
      who: <FactCell fact={retainedClaim?.holdout ?? null} label="holdout" gap={gap} />,
      count: (
        <span className="inline-flex flex-wrap justify-end gap-x-2">
          {denied === null ? (
            /* F1: the progress read decides this count; until it answers it is unread, not unpublished. */
            runIdentity.state === "ready" && read !== null ? none() : <NotRead phase={runIdentity.state === "loading" ? "loading" : "not-read"} />
          ) : (
            <span style={{ color: denied.length > 0 ? "var(--role-holdout)" : undefined }}>{denied.length} denied</span>
          )}
          {disclosure !== null ? (
            <span data-holdout-bars={disclosure.holdout_bars.state}>
              {disclosure.holdout_bars.state === "AVAILABLE" ? (
                <span className="mono text-[10px]">{formatMetric(disclosure.holdout_bars.value, "count")} bars</span>
              ) : disclosure.holdout_bars.state === "DENIED" ? (
                <span
                  className="mono text-[10px] italic"
                  style={{ color: "var(--role-holdout)" }}
                  data-reason-code={disclosure.holdout_bars.reason_code}
                  title={reasonTitle({ state: "NOT_PUBLISHED", reason_code: disclosure.holdout_bars.reason_code })}
                >
                  bars — denied
                </span>
              ) : (
                <Withheld availability={{ state: disclosure.holdout_bars.state, reason_code: disclosure.holdout_bars.reason_code }} what="bars" />
              )}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: "Compare", tone: "var(--ink-faint)", who: none("compare scope, state"), count: none() },
  ];
  return (
    <TableCard
      title="window disclosure — who may read what"
      data-window-disclosure-panel
      role="region"
      aria-label="window disclosure"
      tabIndex={0}
      style={{ ...PANEL_STYLE, boxShadow: "none", flex: "1 1 0", minWidth: "min(340px, 100%)" }}
    >
      <table className="w-full border-collapse text-[12px]">
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.key} data-window-row={row.key} className={index < rows.length - 1 ? "border-b" : undefined} style={{ borderColor: "var(--line-soft)" }}>
              <td className={`${cell} mono`} style={{ color: row.tone }}>{row.key}</td>
              <td className={cell} style={{ color: "var(--ink-soft)" }}>{row.who}</td>
              <td className={`${cell} mono whitespace-nowrap text-right`} data-window-count>{row.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableCard>
  );
}

/**
 * The whole-run artifact manifest, from the run's progress read (P11 / E15) —
 * the same read and the same rows Screen 03 draws. States are the read's
 * (`SEALED`, `WRITING`, `PENDING`, `ABORTED`, `DENIED`); none is inferred.
 */
function ArtifactManifest({ runIdentity }: { runIdentity: RunIdentitySlot }) {
  const read = runIdentity.state === "ready" ? runIdentity.identity.progress : null;
  const snapshot = read?.progress ?? null;
  const bundle = snapshot?.mandatory_bundle ?? null;
  let body: ReactNode;
  let state: string;
  if (runIdentity.state !== "ready") {
    state = runIdentity.state;
    body = (
      <p className="text-[11px]" style={{ color: "var(--ink-faint)" }} data-manifest-absence={runIdentity.state}>
        {runIdentity.state === "loading" ? "reading…" : "not read"}
      </p>
    );
  } else if (read === null) {
    state = "UNAVAILABLE";
    body = (
      <p className="text-[11px]" style={{ color: "var(--ink-soft)" }} data-manifest-absence="UNAVAILABLE">
        <span className="mono text-[10px] italic" style={{ color: "var(--ink-faint)" }}>
          artifact manifest — progress read unavailable
        </span>
      </p>
    );
  } else if (snapshot === null) {
    state = read.availability;
    body = (
      <p className="text-[11px]" style={{ color: "var(--ink-soft)" }} data-manifest-absence={read.availability} data-reason-code={read.availability}>
        <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: read.availability }} what="artifact manifest" />
      </p>
    );
  } else {
    state = "AVAILABLE";
    body = (
      <>
        <ArtifactsTable artifacts={snapshot.artifacts} denied={read.denied_artifacts ?? []} />
        <span className="mono pt-1 text-[10px] italic leading-[1.5]" style={{ color: "var(--ink-faint)" }} data-artifact-no-reader title={ARTIFACT_NO_READER}>
          reader route — not published
        </span>
      </>
    );
  }
  return (
    <TableCard
      title="artifact manifest — whole run"
      data-artifact-manifest={state}
      meta={
        bundle ? (
          <span title={`${bundle.size} bytes · ${bundle.digest}`}>
            progress read · bundle {formatBytes(Number(bundle.size)) ?? bundle.size} · sha256:{shortDigest(bundle.digest)}…
          </span>
        ) : (
          "progress read"
        )
      }
    >
      <div className="flex flex-col px-3 py-1.5">{body}</div>
    </TableCard>
  );
}

function ClaimTab({
  hub,
  retainedClaim,
  runIdentity,
  passport = IDLE_PASSPORT,
  cursor = null,
}: {
  hub: EvidenceHub;
  /** W1 B3: the cursor (window included) this tab sits under, carried into the report and candidate links. */
  cursor?: EvidenceCursor | null;
  retainedClaim: RetainedClaimStrip | null;
  runIdentity: RunIdentitySlot;
  /** F1: the retained lane's read — what the Summary tab's per-fold table is drawn from. */
  passport?: PassportSlot;
}) {
  const claim = hub.claim;
  const certificate = claim.methodology_certificate;
  const issuedClaim = claim.state === "ISSUED";
  /* F1 (400-trial audit): on a sealed retained run the Summary tab draws its per-fold table (and
     every other panel) from the retained lane. The Hub's own absence list then describes the hub
     lane — "per_fold_metrics — not published" under a table drawn from the same screen's lane —
     so the list is read from that same lane: its `source_absences`, plus the per-fold rows only
     when the lane itself did not publish them. */
  const lane = passport.state === "ready" && isRetainedAnswer(passport.evidence) ? passport.evidence : null;
  const laneVerdicts = lane !== null ? (lane as Partial<CurrentSourceEvidence>).fold_verdicts ?? null : null;
  const laneAbsences: [string, Availability][] =
    lane === null
      ? []
      : [
          ...Object.entries((lane as Partial<CurrentSourceEvidence>).source_absences ?? {}).map(
            ([name, fact]): [string, Availability] => [name, (fact as { availability: Availability }).availability],
          ),
          ...(laneVerdicts !== null && laneVerdicts.state !== "AVAILABLE"
            ? [["per_fold_metrics", laneVerdicts.availability as Availability] as [string, Availability]]
            : []),
        ];
  const absences: [string, Availability][] = lane !== null ? laneAbsences : Object.entries(hub.source_absences);
  return (
    <section data-screen-label="Stage 5 · Claim" className="flex flex-col gap-3.5">
      <TabHeading title="Stage 5 · Claim" />

      <section className="flex flex-col gap-2 rounded-[8px] border px-3.5 py-3" data-claim-panel={claim.state} style={PANEL_STYLE}>
        <div className="flex flex-wrap items-baseline gap-2">
          <PanelLabel>stage 5 claim</PanelLabel>
          <span className="mono text-[10px] font-semibold" style={{ color: issuedClaim ? "var(--role-holdout)" : "var(--ink-soft)" }} data-claim-state title={claim.state}>
            {humanise(claim.state)}
          </span>
        </div>
        {claim.text !== null ? (
          <blockquote
            className={`border-l-2 pl-2.5 text-[12px] leading-[1.5] ${issuedClaim ? "mono" : "italic"}`}
            data-claim-quote={claim.state}
            style={
              issuedClaim
                ? { borderColor: "var(--role-holdout)", color: "var(--role-holdout)" }
                : { borderColor: "var(--line-strong)", borderLeftStyle: "dashed", color: "var(--ink-soft)" }
            }
          >
            {claim.text}
          </blockquote>
        ) : (
          <Withheld
            availability={
              isAvailable(claim.availability) ? { state: "NOT_PUBLISHED", reason_code: null } : claim.availability
            }
            what="claim"
          />
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[9.5px] uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
            methodology certificate
          </span>
          {certificate.state === "ISSUED" && certificate.grade !== null ? (
            <>
              <span
                className="mono rounded-[3px] border px-2 text-[13px] font-bold"
                data-cert-grade={certificate.grade}
                title={CERT_TOOLTIP}
                style={{ color: "var(--role-holdout)", borderColor: "var(--role-holdout)", background: "var(--accent-2-soft)" }}
              >
                {certificate.grade}
              </span>
              <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }} data-cert-issued>
                issued {certificate.issued_at_utc_ms === null ? "not published" : utcZ(certificate.issued_at_utc_ms)}
              </span>
            </>
          ) : certificate.state === "NOT_ISSUED" ? (
            <span className="mono text-[10px]" style={{ color: "var(--ink-soft)" }} data-cert-state="NOT_ISSUED" title={certificate.reason_code ?? undefined}>
              not issued
            </span>
          ) : (
            <Withheld availability={{ state: "NOT_PUBLISHED", reason_code: certificate.reason_code }} />
          )}
        </div>
      </section>

      <div className="flex flex-wrap gap-3.5">
        <CertificationTable certificate={certificate} />
        <WindowDisclosureTable hub={hub} retainedClaim={retainedClaim} runIdentity={runIdentity} gap={laneGapOf(passport)} />
      </div>

      <ArtifactManifest runIdentity={runIdentity} />

      <section className="flex flex-col gap-1.5 rounded-[8px] border px-3.5 py-3" data-absences style={PANEL_STYLE}>
        <PanelLabel>declared source absences</PanelLabel>
        {/* Which read declared them: the hub's list and the retained lane's list differ. */}
        {absences.length === 0 ? (
          <p className="text-[11px]" style={{ color: "var(--ink-soft)" }} data-absences-empty={lane !== null ? "lane" : "hub"}>
            {lane !== null ? "The retained lane declares no absence for this run." : "The Hub declares no absence for this run."}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {absences.map(([name, availability]) => (
              <li key={name} className="flex flex-wrap items-baseline gap-2" data-absence={name}>
                <span className="mono text-[10px]" title={name}>{humanise(name)}</span>
                <Withheld availability={availability} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2.5 rounded-[8px] border p-4" data-claim-next style={PANEL_STYLE}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <PanelLabel>next — report and later gates</PanelLabel>
          <span className="inline-flex flex-wrap gap-2">
            <Link
              to={reportHref(hub.run_id, { cursor })}
              data-action="generate-report"
              title="Run report"
              className="mono rounded-[6px] border px-3 py-1 text-[10px] font-semibold uppercase tracking-[.05em]"
              style={{ color: "var(--accent-contrast)", borderColor: "var(--accent)", background: "var(--accent)" }}
            >
              open report →
            </Link>
            {/* P21 · Screen 11 composes and locally seals the candidate for this run. */}
            <Link
              to={rcHref(hub.run_id, { cursor })}
              data-action="release-candidate"
              className="mono rounded-[6px] border px-3 py-1 text-[10px] uppercase tracking-[.05em]"
              style={{ color: "var(--accent)", borderColor: "var(--accent)", background: "transparent" }}
            >
              release candidate →
            </Link>
          </span>
        </div>
        {import.meta.env.VITE_EXECUTION_PREVIEW_ENABLED === "true" ? (
          <div className="no-print flex flex-wrap items-center gap-3" data-execution-hooks="live">
            <Link
              to="/governance/approvals"
              data-action="send-approval-gate"
              className="mono rounded-[6px] border px-4 py-2 text-[11px] font-semibold uppercase tracking-[.05em]"
              style={{ color: "var(--accent)", borderColor: "var(--accent)", background: "transparent" }}
            >
              Send to Approval Gate →
            </Link>
            <Link
              to="/execution?env=paper"
              data-action="register-paper-trading"
              title="Will carry the claim passport and the evidence link; deployment params must equal frozen params or declare a refit."
              className="mono rounded-[6px] border px-4 py-2 text-[11px] font-semibold uppercase tracking-[.05em]"
              style={{ color: "var(--accent-contrast)", borderColor: "var(--accent)", background: "var(--accent)" }}
            >
              Register for Paper Trading →
            </Link>
            <span className="text-[11.5px]" style={{ color: "var(--ink-soft)" }}>
              cert{" "}
              <span className="mono font-semibold">
                {certificate.state === "ISSUED" && certificate.grade !== null ? certificate.grade : humanise(certificate.state)}
              </span>
            </span>
          </div>
        ) : (
          <>
            <SoonHook label="Send to Approval Gate">
              requires a methodology certificate · currently{" "}
              <span className="mono font-semibold">
                {certificate.state === "ISSUED" && certificate.grade !== null ? certificate.grade : humanise(certificate.state)}
              </span>
            </SoonHook>
            <SoonHook
              label="Register for Paper Trading"
              hint="Will carry the claim passport and the evidence link; deployment params must equal frozen params or declare a refit."
            />
          </>
        )}
      </section>
    </section>
  );
}

/* ------------------------------------------------------------ run states */

/** FE-S04-05: a 404 is its own page with a way back, not an empty hub. */
/**
 * F2b: previous / next along the stage line, at the foot of every tab. The tabs
 * are the hub's own, so these are anchors to the same cursor with another stage
 * (a plain click moves the tab in place; a modified click opens the link). The
 * last tab hands on to the run report, the next room of the journey.
 */
function StageNav({
  runId,
  cursor,
  onStage,
}: {
  runId: string;
  cursor: EvidenceCursor;
  onStage: (stage: EvidenceStage) => void;
}) {
  const index = EVIDENCE_STAGES.indexOf(cursor.stage);
  const prev = index > 0 ? EVIDENCE_STAGES[index - 1] : null;
  const next = cursor.stage === "atlas" ? null : index < EVIDENCE_STAGES.length - 1 ? EVIDENCE_STAGES[index + 1] : null;
  const toStage = (stage: EvidenceStage) => serializeCursor({ ...cursor, stage });
  const word = (stage: EvidenceStage) => `${STAGE_TAB[stage].num} ${STAGE_TAB[stage].name}`;
  const go = (stage: EvidenceStage) => (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onStage(stage);
    document.querySelector("[data-stage-card]")?.scrollIntoView?.({ block: "start" });
  };
  const linkStyle = { color: "var(--accent)", borderColor: "var(--line)", background: "var(--paper-raised)" };
  const cls = "mono rounded-[6px] border px-3 py-1 text-[10.5px] uppercase tracking-[.05em]";
  return (
    <nav className="mt-1 flex flex-wrap items-center justify-between gap-2" aria-label="stage navigation" data-stage-nav>
      {prev !== null ? (
        <a href={toStage(prev)} onClick={go(prev)} data-stage-prev={prev} title={`Previous stage · ${STAGE_CRUMB[prev]}`} className={cls} style={linkStyle}>
          ← {word(prev)}
        </a>
      ) : (
        <span />
      )}
      {next !== null ? (
        <a href={toStage(next)} onClick={go(next)} data-stage-next={next} title={`Next stage · ${STAGE_CRUMB[next]}`} className={cls} style={linkStyle}>
          {word(next)} →
        </a>
      ) : null}
      {cursor.stage === "claim" ? (
        <Link
          to={reportHref(runId, { cursor })}
          data-stage-next="report"
          title="Next · the run report"
          className={cls}
          style={linkStyle}
        >
          report →
        </Link>
      ) : null}
    </nav>
  );
}

function RunNotFound({ runId }: { runId: string }) {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-2 px-7 pb-16 pt-5" data-screen="evidence-flow" data-run={runId} data-run-not-found data-run-phase="unavailable">
      <h1 className="sr-only">Evidence flow · run not found</h1>
      <nav className="mono text-[10.5px]" aria-label="Research breadcrumbs">
        <Link to={libraryHref()} style={{ color: "var(--accent)" }}>
          Runs
        </Link>{" "}
        <span aria-hidden="true" style={{ color: "var(--line-strong)" }}>
          /
        </span>{" "}
        <ShortId id={runId} label="run" />
      </nav>
      <RunExitBar runId={runId} state={runTerminalState({ status: null, read: "not-found" })} />
    </div>
  );
}

/** The notice's one action, in the HiFi outline-button grammar. */
function NoticeLink({ to, action, title, children }: { to: string; action: string; title?: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      data-action={action}
      title={title}
      className="mono rounded-[6px] border px-3 py-1 text-[10px] uppercase"
      style={{ color: "var(--accent)", borderColor: "var(--accent)" }}
    >
      {children}
    </Link>
  );
}

/**
 * W3b — the Hub as the header reads it on a sealed retained WFO run. The P04
 * hub answers such a run NOT_PUBLISHED / NOT_READY with its own reason
 * (`P13_SOURCE_EVIDENCE_NOT_PUBLISHED`), which describes the hub lane, not the
 * run. The run identity it carries is kept; the lane facts (availability,
 * revision, engine, adapter, readiness) are the retained lane's. Readiness
 * becomes COMPLETE only when the progress read says the mandatory bundle is
 * SEALED and materialized READY.
 */
export function retainedHubView(
  hub: EvidenceHub,
  evidence: CurrentSourceEvidence,
  readiness: "READY" | "NOT_READY" | null,
): EvidenceHub {
  const provenance = evidence.provenance;
  return {
    ...hub,
    availability: evidence.availability as Availability,
    revision: evidence.revision,
    readiness: readiness === "READY" ? "COMPLETE" : hub.readiness,
    core: {
      ...hub.core,
      engine_version: provenance.engine_version ?? hub.core.engine_version,
      /* The P04 contract types its adapter enum narrowly; the retained id is the run's real one. */
      source_adapter_id: (provenance.source_adapter_id ?? hub.core.source_adapter_id) as EvidenceHub["core"]["source_adapter_id"],
      source_transform_digest: provenance.source_transform_digest ?? hub.core.source_transform_digest,
    },
  };
}

/**
 * What the reader is told about a run whose evidence is not sealed, and the
 * one way out. RF-05 CG-P13-12 made this typed: `lifecycle.phase` says whether
 * the run is still on its way (the only case that earns "watch progress"),
 * and `terminal_outcome` how a finished one ended — so a cancelled run is
 * never told to wait. An older responder without the block falls back to the
 * durable status, as in RF-06 wave A.
 */
export function sealNoticeOf(
  runId: string,
  hub: EvidenceHub,
): { key: string; sentence: string; tip: string | null; action: ReactNode } | null {
  const progress = progressHref(runId);
  const watch = (
    <NoticeLink to={progress} action="watch-progress">
      Progress
    </NoticeLink>
  );
  const record = (
    <>
      <NoticeLink to={progress} action="open-progress-record">
        Progress
      </NoticeLink>
      <NoticeLink to={newRunHref(runId)} action="new-run" title="Same draft, fresh preflight">
        New run
      </NoticeLink>
      <NoticeLink to={libraryHref()} action="open-runs">
        Library
      </NoticeLink>
    </>
  );
  const library = (
    <>
      <NoticeLink to={libraryHref()} action="open-runs">
        Library
      </NoticeLink>
      <NoticeLink to={newRunHref(runId)} action="new-run" title="Same draft, fresh preflight">
        New run
      </NoticeLink>
    </>
  );
  const libraryOnly = (
    <NoticeLink to={libraryHref()} action="open-runs">
      Library
    </NoticeLink>
  );
  const notReady = "The evidence projection for this run is not ready. Nothing below is inferred from the run's status.";
  const liveOf = (status: string | null | undefined) => {
    const t = runTerminalState({ status: status ?? "RUNNING", read: "ok" });
    return t.phase === "queued" || t.phase === "running" ? t : runTerminalState({ status: "RUNNING", read: "ok" });
  };
  const failed = runTerminalState({ status: "FAILED", read: "ok" });
  const cancelled = runTerminalState({ status: "CANCELLED", read: "ok" });
  const attention = runTerminalState({ status: "RECOVERY_REQUIRED", read: "ok" });

  const lifecycle = lifecycleOf(hub);
  if (lifecycle !== null) {
    const word = runStatusWord(lifecycle.display_status ?? lifecycle.durable_status);
    if (lifecycle.phase === "IN_PROGRESS") {
      const live = liveOf(lifecycle.display_status ?? lifecycle.durable_status);
      return { key: "IN_PROGRESS", sentence: live.banner ?? "Running.", tip: live.tip, action: watch };
    }
    if (hub.readiness !== "NOT_READY") return null;
    if (lifecycle.phase === "TERMINAL" && lifecycle.terminal_outcome === "CANCELLED") {
      return { key: "CANCELLED", sentence: cancelled.banner ?? "Cancelled.", tip: cancelled.tip, action: library };
    }
    if (lifecycle.phase === "TERMINAL" && lifecycle.terminal_outcome === "FAILED") {
      return { key: "FAILED", sentence: failed.banner ?? "Failed.", tip: failed.tip, action: record };
    }
    if (lifecycle.phase === "TERMINAL" && lifecycle.terminal_outcome === "COMPLETED") {
      return {
        key: "COMPLETED",
        sentence: `Completed, evidence not published (${reasonTitle(hub.availability)}).`,
        tip: null,
        action: null,
      };
    }
    if (lifecycle.phase === "ATTENTION_REQUIRED") {
      return { key: "ATTENTION_REQUIRED", sentence: attention.banner ?? "Needs recovery.", tip: `${word}. ${attention.tip ?? ""}`.trim(), action: record };
    }
    if (lifecycle.phase === "LEGACY") {
      return {
        key: "LEGACY",
        sentence: "Legacy run.",
        tip: "Recorded as metadata only. It has no sealed evidence to show, and none will arrive.",
        action: libraryOnly,
      };
    }
    return { key: "NOT_PUBLISHED", sentence: "Evidence not ready.", tip: notReady, action: null };
  }

  if (hub.readiness !== "NOT_READY") return null;
  const status = runStatus(hub);
  if (status !== null && LIVE.has(status)) {
    const live = liveOf(status);
    return { key: status, sentence: live.banner ?? "Running.", tip: live.tip, action: watch };
  }
  if (status === "CANCELLED") {
    return { key: status, sentence: cancelled.banner ?? "Cancelled.", tip: cancelled.tip, action: library };
  }
  if (status === "FAILED" || status === "RECOVERY_REQUIRED") {
    const t = status === "FAILED" ? failed : attention;
    return { key: status, sentence: t.banner ?? "", tip: t.tip, action: record };
  }
  return { key: "UNKNOWN", sentence: "Evidence not ready.", tip: notReady, action: null };
}

function SealNotice({ runId, hub }: { runId: string; hub: EvidenceHub }) {
  const notice = sealNoticeOf(runId, hub);
  if (notice === null) return null;
  const lifecycle = lifecycleOf(hub);
  /* One line states the run; the explanation rides in the tooltip and the accessible name. */
  return (
    <section
      className="flex flex-wrap items-center gap-3 rounded-[8px] border px-4 py-2.5"
      data-not-ready={notice.key}
      data-phase={lifecycle?.phase ?? undefined}
      data-run-phase={hubPhase(hub) ?? undefined}
      title={notice.tip ?? undefined}
      style={{ borderColor: "var(--role-holdout)", background: "var(--paper-sunken)" }}
    >
      <span aria-hidden="true" className="inline-block h-[7px] w-[7px] flex-none rounded-full" style={{ background: "var(--role-holdout)" }} />
      <p
        className="text-[11.5px]"
        style={{ color: "var(--ink-soft)" }}
        data-seal-sentence
        aria-label={notice.tip !== null ? `${notice.sentence} ${notice.tip}` : undefined}
      >
        {notice.sentence}
      </p>
      {notice.action}
    </section>
  );
}

/* ---------------------------------------------------------------- screen */

/**
 * The HiFi breadcrumb (`Research / QuantBT Backtest / {run} / {stage}`) lives
 * in the shell's topbar; the screen supplies its tail through the presentation
 * context. Outside the shell (unit tests) there is no topbar to write to.
 */
/**
 * The topbar's real height. Spec 04 §26 pins the strip at 56px "equal to the
 * topbar", but the shell's topbar wraps below ~1100px (65px at 1024, 90px at
 * 660), and a strip pinned at 56 slid under it. Measured, with the token as
 * the fallback where there is no shell (unit tests).
 */
function useTopbarOffset(): string {
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const bar = typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".portal-topbar");
    if (!bar || typeof ResizeObserver !== "function") return;
    const measure = () => setHeight(bar.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  return height === null ? "var(--topbar-h)" : `${height}px`;
}

function useTopbarCrumb(label: string | null) {
  let setEntityLabel: ((value: string | null) => void) | null = null;
  try {
    setEntityLabel = usePresentation().setEntityLabel;
  } catch {
    setEntityLabel = null;
  }
  useEffect(() => {
    if (!setEntityLabel) return;
    setEntityLabel(label);
    return () => setEntityLabel?.(null);
  }, [label, setEntityLabel]);
}

const IDLE_RETAINED: RetainedSeriesSlot = { state: "idle" };
const IDLE_PASSPORT: PassportSlot = { state: "idle" };
const NOOP = () => {};
const IDLE_IDENTITY: RunIdentitySlot = { state: "idle" };
const NO_KINDS: ReadonlyMap<RetainedSeriesKind, RetainedSeriesSlot> = new Map();

export interface EvidenceFlowProps {
  /** §44: the completed-window analytics reads (IS / Holdout / Walk-forward fold), asked once per selector. */
  windowAnalytics?: WindowAnalyticsController;
  runId: string;
  hub: EvidenceHub | null;
  state: ResearchState;
  /** The Hub answered 404: no run with this id in this workspace. */
  notFound?: boolean;
  cursor: EvidenceCursor;
  onStage: (stage: EvidenceStage) => void;
  onFold: (fold: number) => void;
  onResetCursor: () => void;
  /** W5 §3.3: the hand-off (θ*) the reset returns to, and whether the cursor is already on it. */
  handoff?: HandoffTarget | null;
  atHandoff?: boolean;
  /** W5 §3.1: writes `window` into the cursor (one history entry). */
  onWindow?: (next: EvidenceWindow) => void;
  series: ReadonlyMap<SeriesKind, SeriesSlot>;
  ensureSeries: (kind: SeriesKind) => void;
  passport: PassportSlot;
  ensurePassport: () => void;
  /** W3: the retained lane's equity relation. Optional for callers without the lane. */
  retainedSeries?: RetainedSeriesSlot;
  ensureRetainedSeries?: () => void;
  /** W3b: the retained lane's derived series, per kind. */
  retainedKinds?: ReadonlyMap<RetainedSeriesKind, RetainedSeriesSlot>;
  ensureRetainedKind?: (kind: RetainedSeriesKind) => void;
  /** W3b: the run's P11 identity (progress + requested spec), read by the route for a retained run. */
  runIdentity?: RunIdentitySlot;
  onReread: () => void;
}

export function EvidenceFlow({
  runId,
  hub,
  state,
  notFound = false,
  cursor,
  onStage,
  onFold,
  onResetCursor,
  handoff = null,
  atHandoff = false,
  onWindow = NOOP,
  series,
  ensureSeries,
  passport,
  ensurePassport,
  retainedSeries = IDLE_RETAINED,
  ensureRetainedSeries = NOOP,
  retainedKinds = NO_KINDS,
  ensureRetainedKind = NOOP,
  runIdentity = IDLE_IDENTITY,
  onReread,
  windowAnalytics = IDLE_WINDOW_ANALYTICS,
}: EvidenceFlowProps) {
  /* W3: the lane is read as soon as the Hub says the run is not in progress,
     so the claim strip above every tab can show a retained run's claims. */
  const passportSkip = hub ? passportSkipOf(hub) : { key: "NO_HUB", sentence: "" };
  useEffect(() => {
    if (passportSkip === null) ensurePassport();
  }, [passportSkip === null, passport.state === "idle", ensurePassport]); // eslint-disable-line react-hooks/exhaustive-deps
  const retainedClaim = passport.state === "ready" ? (passport.evidence as Partial<CurrentSourceEvidence>).claim ?? null : null;
  /* W3b: a retained answer is the authority for the run's lane facts. */
  const laneEvidence = passport.state === "ready" && isRetainedAnswer(passport.evidence) ? passport.evidence : null;
  /* The route reads the run identity (P11 progress) once the lane answered; the screen only renders it. */
  const laneSeal =
    runIdentity.state === "ready" ? retainedReadiness(runIdentity.identity.progress) : null;
  const view = hub && laneEvidence ? retainedHubView(hub, laneEvidence, laneSeal) : hub;
  const laneSelection = (() => {
    if (!laneEvidence || runIdentity.state !== "ready") return null;
    const folds = runIdentity.identity.progress?.progress?.folds ?? [];
    const picks = folds.flatMap((fold) => (fold.selection && fold.selection.state === "AVAILABLE" ? [fold.selection] : []));
    const head = picks[0];
    if (head === undefined || !picks.every((pick) => pick.scope === "GLOBAL_STUDY" && pick.params_digest === head.params_digest)) return null;
    return { trial: head.trial ?? null, sourceId: head.source_trial_id ?? null, paramsDigest: head.params_digest ?? null };
  })();
  const laneSummary = laneEvidence
    ? `${retainedTiles(laneEvidence).filter((tile) => tile.value !== null).length} of ${TILE_ORDER.length} metrics · ${laneEvidence.series.length} series`
    : null;
  const progressRead = runIdentity.state === "ready" ? runIdentity.identity.progress : null;
  /* W4B: a run with nothing sealed is ONE status panel (the notice, with its exits), and a tab only for a stage that
     started. Summary, Claim and Atlas have nothing real to show for it, so they are not tabs. */
  const phase = view ? hubPhase(view) : null;
  const statusOnly =
    view !== null && laneEvidence === null && view.readiness === "NOT_READY" && phase !== null && ["queued", "running", "failed", "cancelled", "attention"].includes(phase);
  const tabStages: readonly EvidenceStage[] =
    statusOnly && view !== null
      ? (["split", "search", "freeze", "execute"] as const).filter((stage) => {
          const state = view.stages.find((row) => row.key === STAGE_KEY[stage])?.state;
          return state === "DONE" || state === "RUNNING";
        })
      : EVIDENCE_STAGES;
  const shownStage: EvidenceStage = tabStages.includes(cursor.stage) ? cursor.stage : (tabStages[0] ?? cursor.stage);
  const shownCursor: EvidenceCursor = shownStage === cursor.stage ? cursor : { ...cursor, stage: shownStage };
  const evidenceWindow = { named: cursor.window, window: cursor.window ?? DEFAULT_WINDOW, setWindow: onWindow };
  const [datasetOpen, setDatasetOpen] = useState(false);
  const datasetTrigger = useRef<HTMLButtonElement>(null);
  const datasetWasOpen = useRef(false);
  const datasetPanelId = useId();
  const tabRow = useRef<HTMLDivElement>(null);
  const [tabRowHeight, setTabRowHeight] = useState(0);
  const topbar = useTopbarOffset();
  const summaryVisited = useRef(false);
  if (cursor.stage === "summary") summaryVisited.current = true;
  const summaryKept = summaryVisited.current;

  /* D1: the run is the shell's crumb now (`researchRunCrumb`), written once as
     `R-WFO-118` for every run-scoped address instead of as a 13-character
     slice of the id here. This screen names only the stage, because only this
     screen knows it — the cursor is in the hash. */
  useTopbarCrumb(notFound ? null : STAGE_CRUMB[cursor.stage]);

  /* FE-S04-07: closing the panel, by the chip or by Escape, hands focus back to the chip. */
  useEffect(() => {
    if (datasetOpen) {
      datasetWasOpen.current = true;
    } else if (datasetWasOpen.current) {
      datasetWasOpen.current = false;
      datasetTrigger.current?.focus();
    }
  }, [datasetOpen]);
  const closeDataset = useCallback(() => setDatasetOpen(false), []);

  /*
   * Sticky like the HiFi: the tab card slides up under the topbar until only
   * its cursor bar shows. The HiFi pins the card at `top:0` beneath a 56px
   * topbar, which hides the 48px tab row and clips 8px of the cursor bar; this
   * pins it at (measured topbar − measured tab row), so the cursor bar shows
   * whole at every width the topbar wraps to.
   */
  useEffect(() => {
    const element = tabRow.current;
    if (!element || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => setTabRowHeight(element.getBoundingClientRect().height));
    observer.observe(element);
    return () => observer.disconnect();
  }, [notFound]);

  if (notFound) return <RunNotFound runId={runId} />;

  return (
    <LaneReadFailedContext.Provider value={passport.state === "refused" && passport.refusal.mayRetry && passportSkip === null}>
    <div
      className="mx-auto flex w-full max-w-[1440px] flex-col gap-3.5 px-7 pb-16 pt-5"
      data-screen="evidence-flow"
      data-run={runId}
    >
      <RunHeader
        runId={runId}
        hub={view}
        datasetOpen={datasetOpen}
        datasetTrigger={datasetTrigger}
        datasetPanelId={datasetPanelId}
        onToggleDataset={() => setDatasetOpen((open) => !open)}
      />
      {view && datasetOpen ? <DatasetPanel hub={view} id={datasetPanelId} onClose={closeDataset} /> : null}
      <RunDeclarationRead fact={laneEvidence?.run_declaration ?? view?.run_declaration} />

      {statusOnly ? null : (
        <ClaimPassport
          hub={view}
          state={state}
          onJump={onStage}
          retained={retainedClaim}
          laneReadiness={laneEvidence ? (laneSeal ?? "not read") : null}
        />
      )}

      {/* QA S04-U4: a failed read of the sealed evidence is an error with a retry, never "not published". */}
      {passport.state === "refused" && passportSkip === null ? (
        <section
          className="flex flex-wrap items-center gap-3 rounded-[8px] border px-4 py-2.5"
          data-passport-error={passport.refusal.state}
          data-reason-code={passport.refusal.code ?? undefined}
          role="alert"
          style={{ borderColor: "var(--role-holdout)", background: "var(--paper-sunken)" }}
        >
          <span aria-hidden="true" className="inline-block h-[7px] w-[7px] flex-none rounded-full" style={{ background: "var(--role-holdout)" }} />
          <p className="text-[11.5px]" style={{ color: "var(--ink-soft)" }} title={passport.refusal.detail ?? undefined}>
            Sealed evidence could not be read. {passport.refusal.message}
          </p>
          {passport.refusal.mayRetry ? (
            <button type="button" className="btn-ghost mono text-[10px]" data-action="reread-passport" onClick={onReread}>
              read again
            </button>
          ) : null}
        </section>
      ) : null}

      {view && !(laneEvidence && laneSeal === "READY") && !(passport.state === "refused" && passportSkip === null) ? <SealNotice runId={runId} hub={view} /> : null}

      {/* Tabs and cursor: one card, sticky (HiFi). */}
      {tabStages.length === 0 ? null : (
      <div
        className="sticky z-[25] rounded-[6px] border"
        data-stage-card
        style={{
          top: `calc(${topbar} - ${tabRowHeight}px)`,
          borderColor: "var(--line)",
          background: "var(--paper-raised)",
          boxShadow: "var(--shadow-e2)",
        }}
      >
        <StageTabs cursor={shownCursor} hub={view} onStage={onStage} rowRef={tabRow} summary={laneSummary} stages={tabStages} />
        {statusOnly ? null : (
        <CursorBar
          runId={runId}
          cursor={cursor}
          unread={hub === null ? (state.state === "loading" ? "loading" : "not-read") : null}
          lanePending={
            hub !== null &&
            passportSkip === null &&
            (passport.state === "idle" || passport.state === "loading" || (laneEvidence !== null && runIdentity.state !== "ready"))
          }
          folds={hub?.core.fold_navigation}
          onFold={onFold}
          onReset={onResetCursor}
          laneSelection={laneSelection}
          handoff={handoff}
          atHandoff={atHandoff}
        />
        )}
      </div>
      )}

      {tabStages.length === 0 ? null : (
      <ResearchPanel
        title={STAGE_CRUMB[shownStage]}
        variant="plain"
        state={state}
        minBodyHeight={260}
        recovery={
          state.mayRetry ? (
            <button type="button" className="btn-ghost mono text-[10px]" data-action="reread" onClick={onReread}>
              reread hub
            </button>
          ) : undefined
        }
      >
        {hub && shownStage !== "summary" ? (
          <div
            role="tabpanel"
            id={`ef-panel-${shownStage}`}
            aria-labelledby={`ef-tab-${shownStage}`}
            data-panel={shownStage}
          >
            {shownStage === "claim" ? (
              <ClaimTab hub={hub} retainedClaim={retainedClaim} runIdentity={runIdentity} passport={passport} cursor={cursor} />
            ) : shownStage === "atlas" ? (
              <AtlasSummaryCard hub={hub} runId={runId} />
            ) : (
              /* W4B (Bobby 2026-10-02): the tab is the summary; the deep dive is one click away with the cursor. */
              <StageSummaryCard
                stage={shownStage}
                hub={hub}
                runId={runId}
                cursor={cursor}
                windowNamed={evidenceWindow.named}
                chip={(() => {
                  const row = hub.stages.find((entry) => entry.key === STAGE_KEY[shownStage]);
                  return row ? stageChip(row.state, hubPhase(hub)) : null;
                })()}
                progress={progressRead}
                laneSelection={laneSelection}
              />
            )}
          </div>
        ) : null}
        {/*
          * Spec 04 §11: other tabs unmount; Summary keeps its chart instances.
          * Once opened it stays mounted and is only hidden, so coming back to
          * it does not rebuild four charts (FE-S04-12: 107 ms → one repaint).
          */}
        {hub && summaryKept && !statusOnly ? (
          <div
            role="tabpanel"
            id="ef-panel-summary"
            aria-labelledby="ef-tab-summary"
            data-panel={shownStage === "summary" ? "summary" : undefined}
            data-panel-kept="summary"
            hidden={shownStage !== "summary"}
          >
            {endedWithoutEvidence(hub) ? null : <SummaryTab
              hub={hub}
              runId={runId}
              cursor={cursor}
              evidenceWindow={evidenceWindow.window}
              onWindow={evidenceWindow.setWindow}
              onFold={onFold}
              series={series}
              ensureSeries={ensureSeries}
              passport={passport}
              ensurePassport={ensurePassport}
              retainedSeries={retainedSeries}
              ensureRetainedSeries={ensureRetainedSeries}
              retainedKinds={retainedKinds}
              ensureRetainedKind={ensureRetainedKind}
              windowAnalytics={windowAnalytics}
            />}
          </div>
        ) : null}
        {hub && !statusOnly ? <StageNav runId={runId} cursor={cursor} onStage={onStage} /> : null}
      </ResearchPanel>
      )}
    </div>
    </LaneReadFailedContext.Provider>
  );
}
