/**
 * AI Native Loop — route builders (ANX-01, API_AND_TOOL §9).
 *
 * AI Native keeps its address under the QuantBT root but is its own surface:
 * the Portal shell mounts the module directly, not QuantBTModule. Every path
 * here, ours and the Research screens we link to, comes from `QUANTBT_ROOT` or
 * Research's own link builders rather than being spelled again.
 *
 * What this file never does: parse a session id. Ids are opaque server values
 * (`ses_…`); they are percent-encoded into the path and read back by the
 * router, never split, compared or validated in the browser.
 */

import { compareHref } from "../../research/compareClient"; // S12-P4A (QF-05-05)
import { alphaImportHref, newRunPrefillHref } from "../../research/lineageClient";
import { lineageRunHref } from "../../research/runLinks";
import { runScreenPath } from "../../research/runScreenHref";
import { resolveScreenRoute } from "../../research/screenRoutes";
import { QUANTBT_ROOT, runTabPath } from "../quantbt/routes";

/** `/research/quantbt/ai-native` — 00 Loop Map. */
export const AI_NATIVE_ROOT = `${QUANTBT_ROOT}/ai-native`;

/** `/research/quantbt/ai-native/start` — 01 Start research, no session yet. */
export const AI_NATIVE_START = `${AI_NATIVE_ROOT}/start`;

/** 01 bound to one session. */
export function sessionPath(sessionId: string): string {
  return `${AI_NATIVE_ROOT}/s/${encodeURIComponent(sessionId)}`;
}

/** `/research/quantbt/ai-native/read-results` — 05 Read results, cold entry (no session: evidence UNBOUND, in-screen picker). */
export const AI_NATIVE_READ = `${AI_NATIVE_ROOT}/read-results`;

/** 05 Read results bound to one session (the evidence it reads is the session's receipts). */
export function readResultsPath(sessionId: string): string {
  return `${AI_NATIVE_READ}/${encodeURIComponent(sessionId)}`;
}

/** `/research/quantbt/ai-native/write` — 02 Write indicator, cold entry (source and data UNBOUND, chat usable). */
export const AI_NATIVE_WRITE = `${AI_NATIVE_ROOT}/write`;

/** 02 Write indicator bound to one session (its market context, ranges and analyses are the session's). */
export function writePath(sessionId: string): string {
  return `${AI_NATIVE_WRITE}/${encodeURIComponent(sessionId)}`;
}

// S4-A2
/** `/research/quantbt/ai-native/refine` — 03 Refine candidate, cold entry (no source: inline picker, chat usable). */
export const AI_NATIVE_REFINE = `${AI_NATIVE_ROOT}/refine`;

/** 03 Refine candidate bound to one session (its draft is the session's draft axis). */
export function refinePath(sessionId: string): string {
  return `${AI_NATIVE_REFINE}/${encodeURIComponent(sessionId)}`;
}

/**
 * Router state 02 hands to 03 (`Next: check the candidate → 03 Refine`): the
 * exact accepted revision the reader saw, never source text. It travels in
 * history state, not the URL; 03 compares it with the draft head it reads.
 */
export interface RefineEntryState {
  source_ref: { kind: "WORKSPACE_REVISION"; draft_id: string; revision_id: string; digest: string };
}
// end S4-A2

// S5-A1
/** `/research/quantbt/ai-native/verify` — 04 Verify with QuantBT, cold entry (no experiment: inline picker of registered versions, chat usable). */
export const AI_NATIVE_VERIFY = `${AI_NATIVE_ROOT}/verify`;

/** 04 Verify with QuantBT bound to one session (its experiment is the session's latest, Q-11). */
export function verifyPath(sessionId: string): string {
  return `${AI_NATIVE_VERIFY}/${encodeURIComponent(sessionId)}`;
}

/**
 * Router state 03 `Prepare experiment` and 02 `Quick QuantBT probe` hand to
 * 04: the experiment the server just created, never a plan body or a run id.
 * It travels in history state, not the URL; 04 reads the experiment itself.
 */
export interface VerifyEntryState {
  experiment_id: string;
}
// end S5-A1

// S7-A1
/** `/research/quantbt/ai-native/next` — 06 Next version, cold entry (no session: source picker, chat usable, no run required). */
export const AI_NATIVE_NEXT = `${AI_NATIVE_ROOT}/next`;

/** 06 Next version bound to one session (its draft, pinned alpha and profile are the session's). */
export function nextPath(sessionId: string): string {
  return `${AI_NATIVE_NEXT}/${encodeURIComponent(sessionId)}`;
}

/**
 * Router state 05 `Review decision` hands to 06: the decision in focus, never
 * a decision body. The target key `ai_native_next` takes a session id (the
 * route); a decision id travels here, in history state, not in the URL. 06
 * looks the id up in the profile it reads and says so when it is not there.
 */
export interface NextEntryState {
  decision_id: string;
}
/** S11-F2 (C-L4): 06 is keyed by its session; the branch a parent just created travels to the child's 06 as this state (its receipt line). */
export interface NextBranchEntryState {
  branch: { branch_id: string; line: string; at_utc_ms: number };
}
// end S7-A1

/** S12-P24 (QF-01-07): the draft a Start entry of 01 created or picked; 02 opens on it. History state, never in the URL. */
export interface WriteEntryState {
  start_draft_id: string;
}

/** Screen 14, as a path for the tooltips that print it. */
export const ALPHA_IMPORT_PATH = alphaImportHref();

/** 00 opened on its capability card (01's route chip links here). */
export const AI_NATIVE_CAPABILITY = `${AI_NATIVE_ROOT}#capability`;

/**
 * The navigation target keys ANX-01 can resolve locally. A key outside this
 * list is rejected (00-A09, UXB-T096) — the browser never builds a route from
 * a string the server or the model sent.
 */
export const NAVIGATION_TARGETS = {
  ai_native_loop: () => AI_NATIVE_ROOT,
  /* S12-P4A: 00 opened on its capability card (the route chip of 01–06). */
  ai_native_capability: () => AI_NATIVE_CAPABILITY,
  ai_native_start: () => AI_NATIVE_START,
  ai_native_session: (ref: string | null) => (ref ? sessionPath(ref) : null),
  /* 05 (spec 05 §5, §10): the run screens open through the Research link
     builder, the one place that knows the run path table — same-origin, the
     run id percent-encoded, nothing else carried. */
  ai_native_read: (ref: string | null) => (ref ? readResultsPath(ref) : AI_NATIVE_READ),
  evidence_hub: (ref: string | null) => (ref ? runScreenPath(ref, "hub") : null),
  split_detail: (ref: string | null) => (ref ? runScreenPath(ref, "split") : null),
  search_detail: (ref: string | null) => (ref ? runScreenPath(ref, "search") : null),
  freeze_detail: (ref: string | null) => (ref ? runScreenPath(ref, "freeze") : null),
  execute_replay: (ref: string | null) => (ref ? runScreenPath(ref, "execute") : null),
  run_report: (ref: string | null) => (ref ? runScreenPath(ref, "report") : null),
  release_candidate: (ref: string | null) => (ref ? runScreenPath(ref, "release-candidate") : null),
  /* `Send to full verification`: New Run. S12-P4A (VD-F04-1 closed): with a registered version it opens New Run bound to it
     through New Run's own prefill query (`?alpha=&av=`, percent-encoded, never parsed here); New Run submits nothing by itself. */
  new_run: (_ref: string | null = null, binding?: NewRunBinding | null) =>
    binding ? fullVerificationHref(binding) : resolveScreenRoute("new_run"),
  /* 02 (spec 02 §5, §10): cold-entry `Import source` / `Open Alpha Import` → Alpha Import; nothing is carried. */
  alpha_import: () => ALPHA_IMPORT_PATH,
  /* 02 Write indicator, cold entry or bound to a session (target key `ai_native_write`, spec 02 header). */
  ai_native_write: (ref: string | null) => (ref ? writePath(ref) : AI_NATIVE_WRITE),
  // S4-A2 · 03 Refine candidate, cold entry or bound to a session (target key `ai_native_refine`, spec 03 header).
  ai_native_refine: (ref: string | null) => (ref ? refinePath(ref) : AI_NATIVE_REFINE),
  // S5-A1 · 04 Verify with QuantBT, cold entry or bound to a session (target key `ai_native_verify`, spec 04 header).
  ai_native_verify: (ref: string | null) => (ref ? verifyPath(ref) : AI_NATIVE_VERIFY),
  /* S5-A1 · Run Progress of one run id (the `navigation.resolve` target the experiment axis publishes once a run is linked); cancel lives there. */
  run_progress: (ref: string | null) => (ref ? runScreenPath(ref, "progress") : null),
  /* S5-A1 · `Open Run Library` when a submit outcome stays unknown (lookup unavailable · BR-14): the library, nothing carried. */
  /* S12-P29: `?alpha=` is the Library's own filter (`filtersFromSearch`); the id is percent-encoded and goes nowhere else. */
  run_library: (alpha: string | null = null) => `${resolveScreenRoute("run_library")}${alpha ? `?alpha=${encodeURIComponent(alpha)}` : ""}`,
  // end S5-A1
  /* S12-P4A (QF-05-05): Research Compare in pair mode for one alpha and two runs the reader picked (05 `Open in Compare`);
     the ids are percent-encoded by Research's own link builder, nothing is computed here. */
  research_compare: (_ref: string | null = null, _binding?: NewRunBinding | null, pair?: ComparePair | null) =>
    pair ? compareHref(pair.alpha_id, { mode: "pair", runs: [pair.left_run_id, pair.right_run_id] }) : null,
  // S7-A1 · 06 Next version, cold entry or bound to a session (target key `ai_native_next`, spec 06 header); the ref is a session id, a decision in focus travels as `NextEntryState`.
  ai_native_next: (ref: string | null) => (ref ? nextPath(ref) : AI_NATIVE_NEXT),
  /* Screen 10 Attempt Lineage: of an alpha (ref), or of one version of it (binding, `?av=`). This is also the home of an alpha version: the
     shipped `alphas/:alphaId/:version` page answers 404 for a research alpha, which is why Research itself maps `alpha_version_legacy` here (RunLibrary `LEGACY_PICK_REPLACEMENT`). */
  attempt_lineage: (ref: string | null, binding?: NewRunBinding | null) =>
    binding ? lineageRunHref(binding.alpha_id, { av: binding.alpha_version_id }) : ref ? lineageRunHref(ref) : null,
  /* The one screen a legacy 1.0.8 run has (RunLibrary `openTarget`): it has no Evidence Flow and no Progress. `runTabPath`, not the journey resolver:
     the published RunId admits `.`, which that resolver's IDENTIFIER refuses, and a refused id would draw no link and no reason. */
  run_overview_legacy: (ref: string | null) => (ref ? runTabPath(ref, "overview") : null),
  /* Engine Atlas: what 00 `Engine has` reads. */
  engine_atlas: () => resolveScreenRoute("engine_atlas"),
} as const;

export type NavigationTargetKey = keyof typeof NAVIGATION_TARGETS;

/**
 * S12-P4A (QF-03-18, QF-04-21): the registered version `Send to full verification` binds New Run to — the exact ids the server
 * published for the registration, both opaque. Only the `new_run` target reads it.
 */
export interface NewRunBinding {
  alpha_id: string;
  alpha_version_id: string;
  /**
   * A3 §7.1 (DX-339): the run 05 reads, when `Send to full verification` starts from one. New Run copies that run's
   * admitted declaration (`?from=`: dataset, symbol, timeframe, windows, route, pins; the submission names it CLONE_OF)
   * and opens on its Optimization step, where the person chooses the native protocol. Opaque, never parsed here.
   */
  from_run_id?: string | null;
  /**
   * A3 W2D (A3 §7.1–7.2): the search protocol the 05 offer names, verbatim from the setup options the server answered for
   * that run's binding (an ENABLED `advanced` profile). New Run selects it after the copy lands, when the cell admits it,
   * and says it refused otherwise; it then opens on Walk-forward, where the protocol and its span are declared.
   */
  protocol?: { protocol: "advanced" | "three_window_decay"; mode: string; schedule: string; profile_id: string } | null;
}

/**
 * New Run bound to the version (`?alpha=&av=`) and, from a run, that run's declaration (`&from=`): on Optimization, or with a named protocol
 * (`&protocol=&mode=&schedule=&profile=`) on Walk-forward, where that protocol and its walk-forward span are declared.
 */
export function fullVerificationHref(binding: NewRunBinding): string {
  const base = newRunPrefillHref(binding.alpha_id, binding.alpha_version_id);
  if (!binding.from_run_id) return base;
  const named = binding.protocol ?? null;
  const query: Record<string, string> = named
    ? { from: binding.from_run_id, protocol: named.protocol, mode: named.mode, schedule: named.schedule, profile: named.profile_id, step: "windows" }
    : { from: binding.from_run_id, step: "optimization" };
  return `${base}&${new URLSearchParams(query).toString()}`;
}

/** S12-P4A (QF-05-05): the alpha and the two runs `research_compare` opens (opaque ids the reader picked from server lists). */
export interface ComparePair {
  alpha_id: string;
  left_run_id: string;
  right_run_id: string;
}

/** The route for an allowlisted target, or null when the key is not one of ours. */
export function resolveNavigationTarget(targetKey: string, ref: string | null, binding?: NewRunBinding | null, pair?: ComparePair | null): string | null {
  if (!Object.prototype.hasOwnProperty.call(NAVIGATION_TARGETS, targetKey)) return null;
  const build = NAVIGATION_TARGETS[targetKey as NavigationTargetKey] as (ref: string | null, binding?: NewRunBinding | null, pair?: ComparePair | null) => string | null;
  return build(ref, binding, pair);
}
