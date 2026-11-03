/**
 * Presentation mapping for Portal domain state — U02 Shared Foundations.
 *
 * Pure functions only: no React, no fetch. They encode the rules that must
 * hold identically on every screen, so they can be unit-tested once instead of
 * being re-implemented per view:
 *
 *  - runtime badges read `availability.state`, never `maturity` (handoff §3);
 *  - a `null` value under unavailable/denied/commissioned is a STATE, never a
 *    number — it must not degrade to `0`, `-` or "N/A" (handoff §4);
 *  - the seven required component states stay distinguishable from each other
 *    (loading / empty / partial / stale / denied / unavailable / terminal).
 *
 * UI copy is Vietnamese; domain terms stay English (CLAUDE.md §3.8).
 */
import type {
  AvailabilityReasonCode,
  AvailabilityState,
  CapabilityAvailability,
  FeatureDataMode,
  FeatureMaturity,
  PortalEnvironment,
  SummaryMetric,
} from "../portal/contracts";

/* -------------------------------------------------------------------------
 * Component states
 * ---------------------------------------------------------------------- */

/**
 * The complete set every async surface must be able to express. `partial` and
 * `stale` are deliberately distinct from `unavailable`: partial means some
 * sources answered, stale means the answer is real but older than its
 * freshness contract.
 */
export type ComponentState =
  | "loading"
  | "empty"
  | "available"
  | "partial"
  | "stale"
  | "denied"
  | "unavailable"
  | "commissioned"
  | "failed-retryable"
  | "terminal";

export const COMPONENT_STATES: readonly ComponentState[] = [
  "loading",
  "empty",
  "available",
  "partial",
  "stale",
  "denied",
  "unavailable",
  "commissioned",
  "failed-retryable",
  "terminal",
] as const;

/** Visual tone. Colour is never the only channel — callers also render text. */
export type Tone = "neutral" | "good" | "warning" | "bad" | "muted" | "info";

/* -------------------------------------------------------------------------
 * Runtime availability
 * ---------------------------------------------------------------------- */

export interface StatePresentation {
  /** Short badge label, Vietnamese. */
  label: string;
  tone: Tone;
  /** CSS custom property carrying the semantic colour. */
  colorVar: string;
  bgVar: string;
  /** Non-colour channel so the state survives greyscale/print (§12.3). */
  glyph: string;
  /** Whether a numeric value may be rendered at all in this state. */
  rendersValue: boolean;
}

const AVAILABILITY_PRESENTATION: Record<AvailabilityState, StatePresentation> = {
  available: {
    label: "Available",
    tone: "good",
    colorVar: "var(--state-available)",
    bgVar: "var(--state-available-bg)",
    glyph: "●",
    rendersValue: true,
  },
  degraded: {
    label: "Degraded",
    tone: "warning",
    colorVar: "var(--state-degraded)",
    bgVar: "var(--state-degraded-bg)",
    glyph: "◐",
    rendersValue: true,
  },
  stale: {
    label: "Stale",
    tone: "warning",
    colorVar: "var(--state-stale)",
    bgVar: "var(--state-stale-bg)",
    glyph: "◔",
    rendersValue: true,
  },
  unavailable: {
    label: "Unavailable",
    tone: "muted",
    colorVar: "var(--state-unavailable)",
    bgVar: "var(--state-unavailable-bg)",
    glyph: "○",
    rendersValue: false,
  },
  denied: {
    label: "Denied",
    tone: "bad",
    colorVar: "var(--state-denied)",
    bgVar: "var(--state-denied-bg)",
    glyph: "⊘",
    rendersValue: false,
  },
  commissioned: {
    label: "Not built yet",
    tone: "muted",
    colorVar: "var(--state-commissioned)",
    bgVar: "var(--state-commissioned-bg)",
    glyph: "◌",
    rendersValue: false,
  },
};

export function availabilityPresentation(state: AvailabilityState): StatePresentation {
  return AVAILABILITY_PRESENTATION[state];
}

/** Maps a capability availability onto the component-state vocabulary. */
export function componentStateFor(availability: CapabilityAvailability): ComponentState {
  switch (availability.state) {
    case "available":
      return "available";
    case "degraded":
      return "partial";
    case "stale":
      return "stale";
    case "denied":
      return "denied";
    case "commissioned":
      return "commissioned";
    case "unavailable":
      return availability.retryable ? "failed-retryable" : "unavailable";
  }
}

/* -------------------------------------------------------------------------
 * Reason codes
 * ---------------------------------------------------------------------- */

const REASON_COPY: Record<AvailabilityReasonCode, string> = {
  CAPABILITY_NOT_IMPLEMENTED: "This capability is not implemented in the current phase.",
  UPSTREAM_UNAVAILABLE: "The upstream data source did not respond.",
  UPSTREAM_TIMEOUT: "The upstream source exceeded the summary deadline.",
  INCOMPATIBLE_CONTRACT: "The source contract is incompatible with the current schema.",
  SOURCE_DATA_UNAVAILABLE: "The source is up but has no authoritative data yet.",
  LOCAL_ONLY_STATE: "Planning is running local-first; local state is not shared server state.",
  PERMISSION_DENIED: "This account is not granted read access to the source.",
  STALE_OBSERVATION: "The evidence is older than the source's freshness contract.",
  PARTIAL_SOURCE_FAILURE: "Some sources failed; the rest are still real numbers.",
};

/**
 * Human explanation for a reason code. Returns `null` when there is no code,
 * so callers render nothing rather than inventing a reason.
 */
export function reasonCopy(code: AvailabilityReasonCode | null): string | null {
  return code ? REASON_COPY[code] : null;
}

/* -------------------------------------------------------------------------
 * Registry maturity — static metadata
 * ---------------------------------------------------------------------- */

export interface MaturityPresentation {
  /** `null` means "render no badge": AVAILABLE is the unmarked default. */
  label: string | null;
  colorVar: string;
  /** Nav opacity from guide v0.4 §P0.5. */
  opacity: number;
  /** Dashed outline marks "designed, not deployed". */
  dashed: boolean;
  /** Commissioned/blocked items open a preview, never a live action. */
  interactive: boolean;
}

const MATURITY_PRESENTATION: Record<FeatureMaturity, MaturityPresentation> = {
  AVAILABLE: {
    label: null,
    colorVar: "var(--maturity-available)",
    opacity: 1,
    dashed: false,
    interactive: true,
  },
  PROTOTYPE: {
    label: "PROTOTYPE",
    colorVar: "var(--maturity-prototype)",
    opacity: 1,
    dashed: false,
    interactive: true,
  },
  COMMISSIONED: {
    label: "SOON",
    colorVar: "var(--maturity-commissioned)",
    opacity: 0.58,
    dashed: true,
    interactive: true,
  },
  BLOCKED: {
    label: "BLOCKED",
    colorVar: "var(--maturity-blocked)",
    opacity: 0.38,
    dashed: true,
    interactive: false,
  },
  HIDDEN: {
    label: null,
    colorVar: "var(--maturity-deprecated)",
    opacity: 0,
    dashed: false,
    interactive: false,
  },
  DEPRECATED: {
    label: "LEGACY",
    colorVar: "var(--maturity-deprecated)",
    opacity: 0.55,
    dashed: false,
    interactive: true,
  },
};

export function maturityPresentation(maturity: FeatureMaturity): MaturityPresentation {
  return MATURITY_PRESENTATION[maturity];
}

/**
 * Sidebar chips for SOON and PROTOTYPE are not drawn (W3A). This returns the
 * lower-case state word the row exposes in its accessible name instead, or
 * `null` for every maturity whose chip is still drawn (BLOCKED, LEGACY) or
 * unmarked (AVAILABLE).
 */
export function maturityStateName(maturity: FeatureMaturity): "soon" | "prototype" | null {
  if (maturity === "COMMISSIONED") return "soon";
  if (maturity === "PROTOTYPE") return "prototype";
  return null;
}

/** Data-mode banner copy (v0.4 §P0.24). `REAL` gets no banner. */
export function dataModeBanner(mode: FeatureDataMode): string | null {
  switch (mode) {
    case "REAL":
      return null;
    case "FIXTURE":
      return "Prototype data — not for operational decisions.";
    case "STATIC_PREVIEW":
      return "Commissioned — no runtime is wired yet; this is the brief and the wireframe.";
    case "NONE":
      /* A3-G (S12 handoff): NONE says the feature feeds no Portal summary source, not that it has no contract —
         AI Native Loop's own Control API serves it behind its flag. */
      return "Feeds no Portal summary data — its screens read their own service, if it has one.";
  }
}

/* -------------------------------------------------------------------------
 * Environment
 * ---------------------------------------------------------------------- */

const ENVIRONMENT_COLOR: Record<PortalEnvironment, string> = {
  local: "var(--env-local)",
  research: "var(--env-research)",
  paper: "var(--env-paper)",
  sandbox: "var(--env-sandbox)",
  live: "var(--env-live)",
};

export function environmentColorVar(environment: PortalEnvironment): string {
  return ENVIRONMENT_COLOR[environment];
}

/* -------------------------------------------------------------------------
 * Metric rendering — the "never render 0 from null" contract
 * ---------------------------------------------------------------------- */

export type MetricRender =
  | { kind: "value"; text: string; state: AvailabilityState }
  /** No authority for a number. Callers render the badge + reason, not a digit. */
  | { kind: "state"; state: AvailabilityState; label: string; reason: string | null };

/**
 * Decides whether a summary metric may be shown as a number.
 *
 * A value is rendered only when the metric's own availability says it is real.
 * `0` therefore appears exactly when the authority reported a real zero — the
 * `summary.empty` fixture — and never as a stand-in for a missing source.
 */
export function renderMetric(
  metric: SummaryMetric | null,
  format: (value: number | string) => string = String,
): MetricRender {
  if (metric === null) {
    return {
      kind: "state",
      state: "unavailable",
      label: availabilityPresentation("unavailable").label,
      reason: "The summary contract carries no such metric.",
    };
  }
  const state = metric.availability.state;
  const presentation = availabilityPresentation(state);
  if (!presentation.rendersValue || metric.value === null) {
    return {
      kind: "state",
      state,
      label: presentation.label,
      reason: reasonCopy(metric.availability.reason_code),
    };
  }
  return { kind: "value", text: format(metric.value), state };
}

/* -------------------------------------------------------------------------
 * Freshness
 * ---------------------------------------------------------------------- */

export interface Freshness {
  /** `null` when the source published no `as_of`. */
  asOf: string | null;
  ageSeconds: number | null;
  /** True only when the contract declares a window AND the age exceeds it. */
  isStale: boolean;
  staleAfterSeconds: number | null;
}

/**
 * Computes freshness from an availability block.
 *
 * Staleness is never guessed: without both `as_of` and `stale_after_seconds`
 * the result is "unknown age", not "fresh" (v0.5 §12.1 — the frontend does not
 * infer backend health).
 */
export function freshnessOf(
  availability: CapabilityAvailability,
  now: Date = new Date(),
): Freshness {
  const { as_of: asOf, stale_after_seconds: staleAfter } = availability;
  if (!asOf) {
    return { asOf: null, ageSeconds: null, isStale: false, staleAfterSeconds: staleAfter };
  }
  const observed = Date.parse(asOf);
  if (Number.isNaN(observed)) {
    return { asOf, ageSeconds: null, isStale: false, staleAfterSeconds: staleAfter };
  }
  const ageSeconds = Math.max(0, Math.round((now.getTime() - observed) / 1000));
  return {
    asOf,
    ageSeconds,
    isStale: staleAfter !== null && ageSeconds > staleAfter,
    staleAfterSeconds: staleAfter,
  };
}
