/**
 * Screen 00 · Journey Map (P09 composition scope).
 *
 * A reading map of the whole backtest domain: eight phases, each a row of
 * cards. It is not a working screen — spec 00 §5.1 is explicit that it has
 * hover and focus and nothing else, and this component holds no state.
 *
 * Three rules from the P09 handoff shape it:
 *
 *  - **One shell, never two.** The page is shell-free by construction: it
 *    renders no topbar and no sidebar, so the Portal's own shell is the only
 *    one on screen.
 *  - **`target_key` is presentation data, not a path.** Every key is resolved
 *    through `resolveScreenRoute`, and a key this build cannot serve renders as
 *    unreachable rather than as a guessed URL.
 *  - **A journey deep link inspects; it never dispatches.** `pick` and the rest
 *    of the P02 cursor are shown as the server canonicalised them, with
 *    `pick_effect` printed so the reader can see the limit rather than infer it.
 *
 * A card that cannot be reached is still drawn (spec 00 §8): hiding it would
 * quietly shrink the map of the domain, which is the one thing the map is for.
 */

import { ResearchScopedLink as Link } from "./ResearchScopedLink";

import type {
  InspectionCursor,
  JourneyCard,
  JourneyDescriptor,
  JourneyPhase,
} from "./foundationClient";
import { ResearchPanel } from "./ResearchPanel";
import { PageHeader } from "./PageHeader";
import { isAiNativeEntryKey, journeyCardScope, needsAlphaToOpen, needsRunToOpen, opensWithRunId, pickRunHref, resolveJourneyCardRoute, resolveScreenRoute } from "./screenRoutes";
import { aiNativeEntryPath } from "../features/ai-native/state/returnContext";
import type { AiNativeAvailabilityView } from "../features/ai-native/state/entryAvailability"; // A3-G (B4)
import type { ResearchState } from "./state";
import { CursorNotice } from "./CursorNotice";
import { hubHref, libraryHref } from "./runLinks";
import { decodeInspectionCursor, encodeInspectionCursor, type CursorProblem } from "./inspectionCursor";

/** Spec 00 §3.2 — the three card kinds, distinguished visually. */
const TAG_STYLE: Record<
  JourneyCard["target_kind"],
  { border: string; background: string; ink: string; weight: number }
> = {
  SHIPPED: {
    border: "var(--line)",
    background: "var(--paper-raised)",
    ink: "var(--ink-faint)",
    weight: 500,
  },
  RESEARCH_SCREEN: {
    border: "var(--role-holdout)",
    background: "var(--paper)",
    ink: "var(--warn)",
    weight: 700,
  },
  EXECUTION_HANDOFF: {
    border: "var(--ink)",
    background: "var(--paper-sunken)",
    ink: "var(--ink)",
    weight: 700,
  },
};

/** F2b: what each card kind means, as the tooltip of its tag (spec 00 §3.2). */
const TAG_TITLE: Record<JourneyCard["target_kind"], string> = {
  SHIPPED: "Existing portal screen, unchanged",
  RESEARCH_SCREEN: "Redesigned Research screen",
  EXECUTION_HANDOFF: "Hands off to the Execution loop",
};

/* Fewer words: the border and the legend carry the kind; only the hand-off to Execution (and a blocked reason) is a printed tag. The kind's sentence rides in the tooltip. */
const TAG_LABEL: Record<JourneyCard["target_kind"], string | null> = {
  SHIPPED: null,
  RESEARCH_SCREEN: null,
  EXECUTION_HANDOFF: "execution",
};

/**
 * Why a card cannot be opened.
 *
 * The server's availability and this build's routing are different facts and
 * are reported as different words. A screen the descriptor calls `AVAILABLE`
 * that this build does not serve is `NOT ROUTED` — saying `SOON` there would
 * blame the roadmap for a deployment gap, and the reader would stop asking.
 */
export function unreachableReason(card: JourneyCard, route: string | null): string | null {
  if (
    import.meta.env.VITE_EXECUTION_PREVIEW_ENABLED === "true" &&
    (card.target_kind === "EXECUTION_HANDOFF" || card.target_key === "paper_trading") &&
    route !== null
  ) {
    return null;
  }
  if (card.availability === "PLANNED") return "SOON";
  if (card.availability === "DEPENDENCY_REQUIRED") return "BLOCKED";
  if (route === null) return "NOT ROUTED";
  return null;
}

/* The legacy screens are redirected to the redesigned ones, so "shipped hi-fi" no longer names a screen the reader can open: one swatch remains. */
const LEGEND: readonly { kind: "RESEARCH_SCREEN"; label: string }[] = [{ kind: "RESEARCH_SCREEN", label: "redesigned" }];

function TagLegend() {
  return (
    <div className="mono flex flex-none items-center gap-3.5 text-[10px]" style={{ color: "var(--ink-soft)" }} data-legend>
      {LEGEND.map(({ kind, label }) => {
        const tone = TAG_STYLE[kind];
        return (
          <span key={kind} data-legend-tag={kind} title={TAG_TITLE[kind]} className="inline-flex items-center gap-[5px]">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-[2px]"
              style={{
                border: `${kind === "RESEARCH_SCREEN" ? 1.5 : 1}px solid ${tone.border}`,
                background: kind === "RESEARCH_SCREEN" ? "var(--paper)" : "var(--paper-raised)",
              }}
            />
            {label}
          </span>
        );
      })}
    </div>
  );
}

const CARD_CLASS =
  "jm-card flex min-w-0 min-[721px]:min-w-[180px] max-w-[300px] flex-1 flex-col gap-1 rounded-[8px] px-3 py-2.5 shadow-[0_1px_2px_rgba(28,37,50,.05)] transition-[filter,border-color] duration-[120ms] hover:brightness-[.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

/** D2: the badge on a card that opens the Run Library to choose its run. */
export const PICK_RUN_BADGE = "PICK A RUN";
/** CG-S00-AV-01: the badge on a card whose served scope is an Alpha, not a run. */
export const PICK_ALPHA_BADGE = "PICK AN ALPHA";

/** W4A: the served title without its legacy ordinal (`12 · Alpha imports` reads `Alpha imports`). */
function cardName(card: JourneyCard): string {
  const clean = card.title.replace(/^\d{1,2}\s*·\s*/, "");
  if (
    import.meta.env.VITE_EXECUTION_PREVIEW_ENABLED === "true" &&
    (card.target_kind === "EXECUTION_HANDOFF" || card.target_key === "paper_trading")
  ) {
    return clean.replace(/\s+[—-]\s+SOON$/i, "");
  }
  return clean;
}

function CardBody({ card, blocked }: { card: JourneyCard; blocked: string | null }) {
  const tone = TAG_STYLE[card.target_kind];
  return (
    <>
      <span className="flex items-start gap-2">
        <span className="flex-1 text-[12px] font-semibold" style={{ color: "var(--ink)" }}>
          {cardName(card)}
        </span>
        {(blocked ?? TAG_LABEL[card.target_kind]) ? (
          <span
            className="mono flex-none rounded-[3px] border px-[5px] text-[8.5px] uppercase leading-[15px]"
            style={{ color: tone.ink, borderColor: tone.border, fontWeight: tone.weight }}
          >
            {blocked ?? TAG_LABEL[card.target_kind]}
          </span>
        ) : null}
      </span>
    </>
  );
}

/** The card's served description and kind, as its tooltip (the card face carries the title only). */
function cardTitle(card: JourneyCard): string {
  /* Served copy that still calls a redirected screen "shipped" is not repeated. */
  const description = /\bshipped\b/i.test(card.description) ? null : card.description;
  return [description, TAG_TITLE[card.target_kind]].filter(Boolean).join(" · ");
}

/** A3-G (B4): the badge of an AI Native Loop card while the server does not serve AI Native; the reason rides in the tooltip. */
export const AI_NATIVE_OFF_BADGE = "OFF";

function JourneyCardLink({ card, runId, aiNative }: { card: JourneyCard; runId: string | null; aiNative?: AiNativeAvailabilityView }) {
  const route = resolveJourneyCardRoute(card.target_key, runId);
  /* A3-G (B4): an AI Native card the server would refuse is drawn with the reason, not offered as a link. */
  const aiNativeOff = isAiNativeEntryKey(card.target_key) && aiNative?.state === "unavailable" ? aiNative : null;
  const decoded = card.target_fragment ? decodeInspectionCursor(card.target_fragment) : null;
  const fragment = decoded && decoded.problems.length === 0 ? encodeInspectionCursor(decoded.cursor) : "";
  /* F2b: the Atlas opened from a run's map remembers that run, so its crumb returns to the run's Evidence Flow. */
  const atlasRun = card.target_key === "engine_atlas" && runId && !fragment ? `#tab=modes&run=${encodeURIComponent(runId)}` : "";
  const href = route && fragment ? `${route}#${fragment}` : route ? `${route}${atlasRun}` : route;
  /*
   * D2 (audit 00-4): a card that needs a run is not a dead end. Before, 14
   * cards greyed to "SELECT RUN" with nowhere to select one, so the map
   * pointed at nothing past the hub. Now the card opens the Run Library
   * carrying its own target, and the Library opens this screen for the run
   * the reader picks. We do not guess "the latest run" — the reader chooses.
   */
  /*
   * CG-S00-AV-01 / 2_wiring S00: which context a card needs is the server's
   * word (`requires_run` / `requires_alpha`), not something this build derives
   * from its own route table. A card with a declared scope opens directly only
   * when the context in hand already is that scope (a run id on a per-run
   * screen); otherwise it opens the picker the scope calls for.
   */
  const scope = journeyCardScope(card);
  const opensDirectly = scope === "NONE" || (scope === "RUN" && runId !== null && opensWithRunId(card.target_key));
  const picksContext = card.availability === "AVAILABLE" && !opensDirectly && needsRunToOpen(card.target_key);
  const picksRun = picksContext && scope === "RUN";
  const picksAlpha = picksContext && scope === "ALPHA";
  const blocked = aiNativeOff ? AI_NATIVE_OFF_BADGE : picksContext ? null : unreachableReason(card, route);
  const tone = TAG_STYLE[card.target_kind];

  if (picksContext) {
    return (
      <Link
        data-card={card.card_id}
        data-card-kind={card.target_kind}
        data-card-availability={card.availability}
        data-card-picks-run={picksRun ? card.target_key : undefined}
        data-card-picks-alpha={picksAlpha ? card.target_key : undefined}
        title={[cardTitle(card), picksAlpha ? "Opens the Run Library to pick an alpha" : "Opens the Run Library to pick a run"].filter(Boolean).join(" · ")}
        aria-label={`${card.title}: ${picksAlpha ? "pick an alpha" : "pick a run"}`}
        className={CARD_CLASS}
        style={{
          border: `${card.target_kind === "RESEARCH_SCREEN" ? 1.5 : 1}px solid ${tone.border}`,
          background: tone.background,
          cursor: "pointer",
        }}
        to={pickRunHref(card.target_key, scope)}
        data-card-route={pickRunHref(card.target_key, scope)}
      >
        <CardBody card={card} blocked={null} />
      </Link>
    );
  }

  const shared = {
    "data-card": card.card_id,
    "data-card-kind": card.target_kind,
    "data-card-availability": card.availability,
    title: aiNativeOff ? [cardTitle(card), aiNativeOff.words].join(" · ") : cardTitle(card),
    className: CARD_CLASS,
    style: {
      border: `${card.target_kind === "RESEARCH_SCREEN" ? 1.5 : 1}px solid ${tone.border}`,
      background: tone.background,
      opacity: blocked ? 0.55 : 1,
      cursor: blocked ? "not-allowed" : "pointer",
    } as const,
  };

  if (blocked || route === null) {
    /* Drawn, never hidden: the map of the domain must stay complete. The
       badge carries the reason, so a greyed card is not a mystery. */
    return (
      <span {...shared} tabIndex={0} role="link" aria-label={`${card.title}: ${blocked ?? "NOT ROUTED"}`} data-card-unreachable={blocked ?? "NOT ROUTED"} aria-disabled="true">
        <CardBody card={card} blocked={blocked ?? "NOT ROUTED"} />
      </span>
    );
  }

  return (
    <Link {...shared} to={href ?? route} data-card-route={href ?? route}>
      <CardBody card={card} blocked={null} />
    </Link>
  );
}

/**
 * QA UX-16: Attempt Lineage, Engine Atlas and Compare are references reached from the
 * flow, not steps of it, so no arrow runs into or out of them.
 */
const OFF_SEQUENCE_KEYS: readonly string[] = ["attempt_lineage", "engine_atlas", "compare_runs"];
export function isOffSequence(card: Pick<JourneyCard, "target_key">): boolean {
  return OFF_SEQUENCE_KEYS.includes(card.target_key);
}

function PhaseRow({
  phase,
  runId,
  aiNative,
  revision,
}: {
  phase: JourneyPhase;
  runId: string | null;
  aiNative?: AiNativeAvailabilityView;
  revision?: number;
}) {
  const cleanV5 = (revision ?? 0) >= 5;
  const hidePaperSoon = cleanV5 && import.meta.env.VITE_EXECUTION_PREVIEW_ENABLED === "true";
  const researchKeys = cleanV5
    ? new Set(phase.cards.filter((c) => c.target_kind === "RESEARCH_SCREEN").map((c) => c.target_key))
    : null;
  const visibleCards = cleanV5
    ? phase.cards.filter((card) => {
        if (card.card_id === "login") return false;
        if (hidePaperSoon && card.card_id === "paper-soon") return false;
        if (card.target_kind === "SHIPPED" && researchKeys?.has(card.target_key)) return false;
        return true;
      })
    : phase.cards;
  return (
    <section className="flex flex-wrap items-start gap-3.5" data-phase={phase.phase_id}>
      <div className="w-[150px] flex-none pt-1.5">
        <div className="mono text-[11px] font-bold" style={{ color: "var(--accent)" }}>
          P{phase.ordinal}
        </div>
        <h2 className="text-[13px] font-semibold" style={{ color: "var(--ink)", fontFamily: "var(--font-body)" }} data-phase-title title={phase.description}>
          {phase.title}
        </h2>
      </div>
      <div
        className="flex min-w-0 flex-1 flex-wrap items-stretch gap-2 border-l-2 py-1.5 pl-3.5"
        style={{ borderColor: "var(--line-soft)" }}
      >
        {visibleCards.map((card, index) => (
          /* The arrow leads the card it points at, in the same non-wrapping group: when the
             row wraps it starts the next line instead of dangling at the right edge. */
          <span key={card.card_id} className="flex min-w-0 max-w-[320px] flex-1 items-stretch gap-2 max-[720px]:basis-full min-[721px]:min-w-[200px]" data-card-group>
            {index > 0 && !isOffSequence(card) && !isOffSequence(visibleCards[index - 1]) ? (
              <span aria-hidden="true" data-arrow className="self-center text-[12px]" style={{ color: "var(--line-strong)" }}>
                →
              </span>
            ) : null}
            <JourneyCardLink card={card} runId={runId} aiNative={aiNative} />
          </span>
        ))}
      </div>
    </section>
  );
}

/**
 * The cursor a deep link carried, exactly as the server canonicalised it.
 *
 * `pick_effect` is printed rather than implied. The rule it states —
 * inspection only, never promotion — is invisible if the screen merely
 * declines to offer a button, and a reader who cannot see the limit will
 * assume the missing control is a bug.
 */
function InspectionStrip({ inspection }: { inspection: InspectionCursor }) {
  const entries = Object.entries(inspection.cursor).filter(([, value]) => value !== undefined);
  return (
    <div className="flex flex-col gap-1.5" data-inspection>
      <div className="flex flex-wrap items-baseline gap-2">
        <span
          className="mono rounded-[3px] border px-[5px] text-[9px] font-bold leading-[15px]"
          style={{ color: "var(--accent)", borderColor: "var(--accent)" }}
          data-pick-effect
        >
          {inspection.pick_effect}
        </span>
        <span
          className="mono rounded-[3px] border px-[5px] text-[9px] leading-[15px]"
          style={{ color: "var(--ink-soft)", borderColor: "var(--line-strong)" }}
          data-ambiguity
        >
          {inspection.ambiguity_state}
        </span>
      </div>

      {entries.length > 0 ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1" data-cursor-keys>
          {entries.map(([key, value]) => (
            <span key={key} className="flex items-baseline gap-1.5" data-cursor-key={key}>
              <span
                className="mono text-[9px] uppercase tracking-[.07em]"
                style={{ color: "var(--ink-faint)" }}
              >
                {key}
              </span>
              {/* Opaque by contract: shown, never decoded or shortened. */}
              <span className="mono text-[10.5px]" style={{ color: "var(--ink)" }}>
                {value}
              </span>
            </span>
          ))}
        </div>
      ) : (
        <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }} data-no-cursor>
          This link carries no inspection cursor.
        </span>
      )}

      <span className="mono break-all text-[9.5px]" style={{ color: "var(--ink-faint)" }} data-canonical-query>
        {inspection.canonical_query === "" ? "(no query)" : inspection.canonical_query}
      </span>
    </div>
  );
}

/**
 * F3 00-8…10: where a mapping column opens. Same resolution as the cards: the run in
 * hand opens the screen directly, otherwise a run-scoped key opens the Run Library as
 * the picker; a key this build cannot serve is drawn as plain text, never as a guess.
 */
export function mappingHref(targetKey: string, runId: string | null): { href: string; picks: boolean } | null {
  const direct = resolveJourneyCardRoute(targetKey, runId);
  if (direct) return { href: direct, picks: false };
  if (needsRunToOpen(targetKey)) return { href: pickRunHref(targetKey, needsAlphaToOpen(targetKey) ? "ALPHA" : "RUN"), picks: true };
  return null;
}

/** QA UX-7: a mapping row whose shipped side the descriptor words as "no shipped tab" links nothing there. */
export const NO_SHIPPED_TAB = /^\s*[—–-]\s*no shipped tab\b/i;

export interface JourneyMapProps {
  descriptor: JourneyDescriptor | null;
  inspection: InspectionCursor | null;
  state: ResearchState;
  /** RF01-F5: keys the shared codec refused in this link, named rather than dropped. */
  linkProblems?: readonly CursorProblem[];
  /** The run the link scopes to, when it names one — lets the cursor open in Screen 04. */
  runId?: string | null;
  /** Retry only a failed read; never a content or promotion action. */
  onRetry?: () => void;
  /** A3-G (B4): whether the server serves AI Native, for its Loop cards; absent = not read here. */
  aiNative?: AiNativeAvailabilityView;
}

/**
 * The same cursor, handed to Screen 04 through the shared codec: what the
 * server canonicalised here is exactly what the evidence hub reads there.
 */
export function evidenceHrefFor(runId: string, inspection: InspectionCursor): string {
  const hash = encodeInspectionCursor(inspection.cursor as Record<string, string>);
  return `${hubHref(runId)}${hash ? `#${hash}` : ""}`;
}

export function JourneyMap({ descriptor, inspection, state, linkProblems = [], runId = null, onRetry, aiNative }: JourneyMapProps) {
  return (
    <div
      data-screen="journey-map"
      className="mx-auto flex w-full min-w-0 max-w-[1280px] flex-col gap-3 pb-8"
    >
      {/* W4A: one header, no crumb — the top bar shows the path. */}
      <PageHeader
        title={<span data-descriptor-revision={descriptor?.revision}>Journey Map</span>}
        prev={{ label: "Run Library", href: libraryHref() }}
        next={runId ? { label: "Evidence Flow", href: hubHref(runId) } : undefined}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1" data-journey-head>
          <TagLegend />
          {runId === null && descriptor ? (
            <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }} data-pick-hint>
              Cards open after you choose a run.
            </span>
          ) : null}
        </div>
      </PageHeader>

      <div
        className="no-print flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-[11px]"
        style={{ borderColor: "var(--line)", background: "var(--paper-raised)" }}
        data-research-loop-strip
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mono text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--ink-faint)" }}>
            Research loop
          </span>
          <Link to={resolveScreenRoute("alpha_import") ?? "/research/quantbt/alpha-import"} className="rounded border px-2 py-0.5 font-medium" style={{ borderColor: "var(--line)", color: "var(--ink)" }}>
            Alpha Import
          </Link>
          <span aria-hidden="true" style={{ color: "var(--line-strong)" }}>→</span>
          <Link to={libraryHref()} className="rounded border px-2 py-0.5 font-medium" style={{ borderColor: "var(--line)", color: "var(--ink)" }}>
            Run Library
          </Link>
          <span aria-hidden="true" style={{ color: "var(--ink-faint)" }}>·</span>
          <Link to={resolveScreenRoute("new_run") ?? "/research/quantbt/runs/new"} className="rounded border px-2 py-0.5 font-medium" style={{ borderColor: "var(--line)", color: "var(--ink)" }}>
            New Run
          </Link>
          <span aria-hidden="true" style={{ color: "var(--accent)" }}>⇄</span>
          <Link
            to={aiNativeEntryPath("ai_native_loop", { from: "journey_map", fromRef: runId })}
            className="rounded border px-2 py-0.5 font-semibold"
            style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
            data-loop-ai-native
          >
            AI Native Loop
          </Link>
        </div>
        <div className="flex items-center gap-2">
          {import.meta.env.VITE_EXECUTION_PREVIEW_ENABLED === "true" ? (
            <Link
              to={resolveScreenRoute("approval_inbox") ?? "/governance/approvals"}
              className="mono rounded border px-2 py-0.5 text-[10px] font-medium"
              style={{ borderColor: "var(--line)", color: "var(--ink-soft)" }}
              data-loop-approvals
            >
              Approvals · R1 / R2 →
            </Link>
          ) : (
            <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }}>
              Approvals · R1 / R2
            </span>
          )}
        </div>
      </div>

      <ResearchPanel
        title="journey"
        variant="plain"
        recovery={onRetry ? <button type="button" onClick={onRetry} className="btn-ghost self-start">Retry map read</button> : undefined}
        state={state}
        minBodyHeight={160}
      >
        {descriptor ? (
          <div className="flex flex-col gap-3" data-phases>
            {descriptor.phases.map((phase) => (
              <PhaseRow key={phase.phase_id} phase={phase} runId={runId} aiNative={aiNative} revision={descriptor.revision} />
            ))}
            <p className="sr-only" aria-hidden="true" data-descriptor-digest>
              {descriptor.descriptor_id} · {descriptor.content_sha256}
            </p>
          </div>
        ) : null}
      </ResearchPanel>

      <CursorNotice problems={linkProblems} />
      {inspection && runId ? (
        <Link to={evidenceHrefFor(runId, inspection)} className="self-start text-[11px] font-semibold" style={{ color: "var(--accent)" }} data-open-evidence>
          Open this run in Evidence Flow →
        </Link>
      ) : null}
      <div className="hidden" aria-hidden="true">
      <ResearchPanel title="deep link inspection" state={state} minBodyHeight={56}>
        <CursorNotice problems={linkProblems} />
        {inspection ? <InspectionStrip inspection={inspection} /> : null}
        {inspection && runId ? (
          <Link
            to={evidenceHrefFor(runId, inspection)}
            className="mono self-start text-[10.5px]"
            style={{ color: "var(--accent)" }}
            data-open-evidence
          >
            open this cursor in evidence →
          </Link>
        ) : null}
      </ResearchPanel>
      </div>
    </div>
  );
}
