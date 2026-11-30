/**
 * Screen 02 · the order a linked New Run is filled in (A3 W2D, A3 §7.1–7.2).
 *
 * A link can carry a run to copy (`?from=`) and a protocol to declare over it (`?protocol=&mode=&schedule=&profile=`, from
 * 05 `Send to full verification` or the Atlas `declare →`). Both used to be applied by two effects that raced: the
 * mode patch fired when the Atlas arrived, the copy when the run's requested spec arrived, and the later one won. The
 * order is now one list, walked one stage per render, each stage starting only once the one before it has landed:
 *
 *   copy     — the copied declaration is in the draft (or there is no copy, or the copy failed and says so);
 *   protocol — the link's protocol, mode and schedule, checked against the Atlas the step offers, are placed over it;
 *   recipe   — once the run setup answered this binding, the ENABLED recipe the link names (its profile id, else the
 *              same protocol × mode × schedule) fills what picking it by hand fills (trials, seed, folds, inner folds);
 *              a pair no enabled profile opens gets nothing more, so the screen keeps saying why it cannot run;
 *   span     — a walk-forward protocol over a copied three-window run takes its span from the run's own windows when
 *              they are contiguous and the recipe's span ceiling allows it; otherwise it asks, and says why.
 *
 * What this never does: invent a span, a mode the Atlas does not list, or a recipe the setup did not enable; touch the
 * holdout; or overwrite a walk-forward value the copy (or the reader) already holds.
 */

import type { AtlasDocument } from "./atlas";
import type { Recipe } from "./runRecipes";
import { type RunDraft, utcMs } from "./runDraft";

/** The stages, in order; `done` once the link owns nothing more. */
export const PREFILL_ORDER = ["copy", "protocol", "recipe", "span", "done"] as const;
export type PrefillStage = (typeof PREFILL_ORDER)[number];

/** The protocol a link names, verbatim; null fields are not named. */
export interface LinkProtocol {
  protocol: RunDraft["protocol"] | null;
  mode: string | null;
  schedule: string | null;
  profileId: string | null;
}

const PROTOCOLS: readonly RunDraft["protocol"][] = ["three_window_decay", "advanced"];

/** What the address names, or null when it names neither a protocol nor a mode (then nothing past the copy is the link's). */
export function linkProtocolOf(search: string): LinkProtocol | null {
  const query = new URLSearchParams(search);
  const rawProtocol = query.get("protocol");
  const protocol = rawProtocol !== null && (PROTOCOLS as readonly string[]).includes(rawProtocol) ? (rawProtocol as RunDraft["protocol"]) : null;
  const mode = query.get("mode") || null;
  if (protocol === null && mode === null) return null;
  return { protocol, mode, schedule: query.get("schedule") || null, profileId: query.get("profile") || null };
}

/**
 * The protocol stage's change: the protocol when it is one the screen offers; the mode when the Atlas lists it, with the
 * schedule when the mode admits it, else the mode's default (exactly as choosing the mode by hand does). An unknown mode
 * is ignored, never invented.
 */
export function protocolPatch(link: LinkProtocol, atlas: Pick<AtlasDocument, "modes">): Partial<RunDraft> {
  const change: Partial<RunDraft> = {};
  if (link.protocol !== null) change.protocol = link.protocol;
  const entry = link.mode === null ? null : atlas.modes.find((candidate) => candidate.mode_id === link.mode) ?? null;
  if (entry) {
    change.optimizationMode = entry.mode_id;
    change.optimizationSchedule = link.schedule !== null && entry.valid_schedules.includes(link.schedule as never) ? link.schedule : entry.default_schedule;
  }
  return change;
}

/** The ENABLED recipe the link names for this draft: its profile id first, else the same protocol × mode × schedule; null when none. */
export function linkedRecipe(recipes: readonly Recipe[], link: LinkProtocol, draft: Pick<RunDraft, "protocol" | "optimizationMode" | "optimizationSchedule">): Recipe | null {
  const enabled = recipes.filter((recipe) => recipe.enabled && recipe.protocol === draft.protocol
    && recipe.optimizationMode === draft.optimizationMode && recipe.optimizationSchedule === draft.optimizationSchedule);
  return (link.profileId !== null ? enabled.find((recipe) => recipe.profile?.profileId === link.profileId) : undefined) ?? enabled[0] ?? null;
}

export type SpanResult =
  /** Nothing to do: not a walk-forward declaration, or its span is already declared. */
  | { kind: "kept" }
  /** The span was taken from the copied run's windows (empty fields only); `note` says from where. */
  | { kind: "derived"; walkForward: RunDraft["walkForward"]; note: string }
  /** The span is the reader's to declare; `reason` says why it was not derived. */
  | { kind: "needed"; reason: string };

const DAY_MS = 86_400_000;

/**
 * The walk-forward span of a copied three-window run: the analysis runs from the IS start to the OOS end (exclusive) and
 * its first OOS instant is the OOS start, so the copy's IS and OOS stay what they were and its holdout stays outside the
 * analysis, untouched. Only when IS ends where OOS starts (a gap or an overlap has no single first OOS instant) and the
 * recipe's span ceiling (`maxSpanDays`, when served) admits the span; a field already filled is kept.
 */
export function walkForwardSpanOf(draft: Pick<RunDraft, "protocol" | "windows" | "walkForward">, maxSpanDays: number | null): SpanResult {
  if (draft.protocol !== "advanced") return { kind: "kept" };
  const wf = draft.walkForward;
  if (wf.start !== "" && wf.endExclusive !== "" && wf.splitMode !== "") return { kind: "kept" };
  const { is, oos, holdout } = draft.windows;
  const isStart = utcMs(is.start);
  const isEnd = utcMs(is.endExclusive);
  const oosStart = utcMs(oos.start);
  const oosEnd = utcMs(oos.endExclusive);
  if (isStart === null || isEnd === null || oosStart === null || oosEnd === null) {
    return { kind: "needed", reason: "the copied run declares no complete IS and OOS windows" };
  }
  if (isEnd !== oosStart) return { kind: "needed", reason: "the copied run's IS does not end where its OOS starts, so it has no single first OOS instant" };
  if (!(isStart < oosStart && oosStart < oosEnd)) return { kind: "needed", reason: "the copied run's windows are not in order" };
  const spanDays = (oosEnd - isStart) / DAY_MS;
  if (maxSpanDays !== null && spanDays > maxSpanDays) {
    return { kind: "needed", reason: `IS start → OOS end is ${Number(spanDays.toFixed(2))} days, over the recipe's span ≤ ${maxSpanDays} days` };
  }
  const walkForward = {
    ...wf,
    start: wf.start !== "" ? wf.start : is.start,
    endExclusive: wf.endExclusive !== "" ? wf.endExclusive : oos.endExclusive,
    splitMode: wf.splitMode !== "" ? wf.splitMode : oos.start,
  };
  const holdoutWords = holdout.start !== "" && holdout.endExclusive !== "" ? ` · holdout ${holdout.start} → ${holdout.endExclusive} stays outside the analysis` : "";
  return {
    kind: "derived",
    walkForward,
    note: `walk-forward span from the copied run's windows · analysis ${walkForward.start} → ${walkForward.endExclusive} (IS start → OOS end) · first OOS instant ${walkForward.splitMode} (OOS start)${holdoutWords}`,
  };
}
