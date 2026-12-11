/**
 * AI Native Loop — entry resolver and return context, AI Native side of
 * BR-09 / BR-18 / BR-19 / BR-86 (S11-A1).
 *
 * A protected screen (Journey card, Feature Registry entry, Research run
 * screens) can open AI Native through one module route,
 * `/research/quantbt/ai-native/enter?target=<key>&ref=<id>&run=<id>&alpha=<id>&from=<origin>&from_ref=<id>`
 * (`aiNativeEntryPath` builds it).
 * The target key must be one of the AI Native screens below and the origin
 * one of the existing routes below: a key outside either list opens nothing
 * (the browser never builds a route from a string it was sent, 00-A09). The
 * accepted origin travels as history state and draws `Back to <origin>` in
 * the shell; ids stay opaque and are only percent-encoded by the route
 * builders.
 *
 * The other direction: a link leaving AI Native for a Research screen carries
 * `return_context` in history state too (`returnContextAt`, attached by
 * `useResolveNavigation`). Evidence Flow keeps it through its own history
 * writes and draws the way back (S12-P29 R1); the other Research screens do
 * not read it, so from them the way back is the browser's.
 *
 * S12-P29: the Research screens link here (R2–R5). The entry's `ref` is a
 * session id and those screens hold none, so an alpha is never sent as `ref`.
 * Lineage, Alpha Import and Compare send it as `alpha`: opaque like `ref`,
 * carried as history state to a cold 06 or 05 and never part of a route. There
 * it is a selection the person acts on: 06 reads it against the picker's rows,
 * 05 against the run list. Only 01 takes a run, and (W3A, QF-05-14) 05 on a
 * session: the run a Lineage attempt names travels as `returned_run_ref`,
 * which 05 offers to pin and never pins.
 *
 * What this module never does: pin a run or an alpha, create a session or read
 * anything.
 */

import { matchPath } from "react-router-dom";

import { compareHref } from "../../../research/compareClient";
import { alphaImportHref } from "../../../research/lineageClient";
import { QUANTBT_ROOT } from "../../quantbt/routes";
import { AI_NATIVE_NEXT, AI_NATIVE_READ, AI_NATIVE_REFINE, AI_NATIVE_ROOT, AI_NATIVE_START, AI_NATIVE_VERIFY, AI_NATIVE_WRITE, NAVIGATION_TARGETS, resolveNavigationTarget, type NavigationTargetKey } from "../routes";

/** The AI Native screens an entry may open (target keys of `NAVIGATION_TARGETS`). */
export const ENTRY_TARGETS = ["ai_native_loop", "ai_native_start", "ai_native_session", "ai_native_read", "ai_native_write", "ai_native_refine", "ai_native_verify", "ai_native_next"] as const;
export type EntryTarget = (typeof ENTRY_TARGETS)[number];

/** The origins a return link may name: existing routes only, each with the words of its link. */
export const RETURN_ORIGINS = {
  quantbt: { label: "QuantBT", build: () => QUANTBT_ROOT },
  evidence_hub: { label: "Evidence Hub", build: (ref: string | null) => NAVIGATION_TARGETS.evidence_hub(ref) },
  split_detail: { label: "Split", build: (ref: string | null) => NAVIGATION_TARGETS.split_detail(ref) },
  search_detail: { label: "Search", build: (ref: string | null) => NAVIGATION_TARGETS.search_detail(ref) },
  freeze_detail: { label: "Freeze", build: (ref: string | null) => NAVIGATION_TARGETS.freeze_detail(ref) },
  execute_replay: { label: "Execute Replay", build: (ref: string | null) => NAVIGATION_TARGETS.execute_replay(ref) },
  run_report: { label: "Run Report", build: (ref: string | null) => NAVIGATION_TARGETS.run_report(ref) },
  release_candidate: { label: "Release Candidate", build: (ref: string | null) => NAVIGATION_TARGETS.release_candidate(ref) },
  run_progress: { label: "Run Progress", build: (ref: string | null) => NAVIGATION_TARGETS.run_progress(ref) },
  run_library: { label: "Run Library", build: () => NAVIGATION_TARGETS.run_library() },
  /* A3-G (DX-420): the link was on that alpha's registry row, which step 3 (Register) lists: Back lands there, not on step 1. */
  alpha_import: { label: "Alpha Import", build: (ref: string | null) => (ref ? `${alphaImportHref(ref)}#step=register` : alphaImportHref(ref)) },
  /* S12-P29: the ref is the alpha; a pair of runs is not carried, so this returns to the alpha's Compare and browser Back to the pair. */
  research_compare: { label: "Compare", build: (ref: string | null) => (ref ? compareHref(ref) : null) },
  /* S12-P29 R5: the legacy workspace's way back, whichever of its tabs the reader left from. */
  run_overview_legacy: { label: "Run Overview", build: (ref: string | null) => NAVIGATION_TARGETS.run_overview_legacy(ref) },
  new_run: { label: "New Run", build: () => NAVIGATION_TARGETS.new_run() },
  attempt_lineage: { label: "Attempt Lineage", build: (ref: string | null) => NAVIGATION_TARGETS.attempt_lineage(ref) },
  /* A3-G (B2): the Journey's AI Native Loop cards; the ref is the run the map was scoped to, if any. */
  journey_map: { label: "Journey Map", build: (ref: string | null) => `${QUANTBT_ROOT}/journey${ref ? `?run_id=${encodeURIComponent(ref)}` : ""}` },
  /* S12-P4A (QF-05-14): 05 opens 06 Lineage (and Research screens) carrying itself as the origin; Back returns to 05 on that session. */
  ai_native_read: { label: "05 Read", build: (ref: string | null) => NAVIGATION_TARGETS.ai_native_read(ref) },
  /* Every other focus, for the Research screens it opens. */
  ai_native_loop: { label: "Loop Map", build: () => NAVIGATION_TARGETS.ai_native_loop() },
  ai_native_session: { label: "01 Start", build: (ref: string | null) => (ref ? NAVIGATION_TARGETS.ai_native_session(ref) : NAVIGATION_TARGETS.ai_native_start()) },
  ai_native_write: { label: "02 Write", build: (ref: string | null) => NAVIGATION_TARGETS.ai_native_write(ref) },
  ai_native_refine: { label: "03 Refine", build: (ref: string | null) => NAVIGATION_TARGETS.ai_native_refine(ref) },
  ai_native_verify: { label: "04 Verify", build: (ref: string | null) => NAVIGATION_TARGETS.ai_native_verify(ref) },
  ai_native_next: { label: "06 Next", build: (ref: string | null) => NAVIGATION_TARGETS.ai_native_next(ref) },
} as const;
export type ReturnOrigin = keyof typeof RETURN_ORIGINS;

export interface ReturnContext {
  origin: ReturnOrigin;
  ref: string | null;
}

/** An opaque id as sent: 1–256 printable characters, never parsed. */
const REF_MAX = 256;
function opaqueRef(value: string | null): string | null | undefined {
  if (value === null || value === "") return null;
  return value.length <= REF_MAX && !/[\u0000-\u001f\u007f]/.test(value) ? value : undefined;
}

function isOrigin(value: unknown): value is ReturnOrigin {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(RETURN_ORIGINS, value);
}

export type EntryResolution =
  | { kind: "open"; path: string; returnContext: ReturnContext | null; ignoredOrigin: string | null; discussRun?: string; entryAlpha?: string; returnedRun?: string }
  | { kind: "refused"; reason: string };

export const ENTRY_TARGET_REFUSED = "this entry names no AI Native screen · nothing was opened";
export const ENTRY_REF_REFUSED = "this entry carries an id that is not an opaque reference · nothing was opened";
export const ENTRY_REF_REQUIRED = "this screen opens from a session id · nothing was opened";

/** One entry query → the route to open and the return context to carry, or a refusal; never a route outside the allowlists. */
export function resolveEntry(query: URLSearchParams): EntryResolution {
  const target = query.get("target") ?? "";
  if (!(ENTRY_TARGETS as readonly string[]).includes(target)) return { kind: "refused", reason: ENTRY_TARGET_REFUSED };
  const ref = opaqueRef(query.get("ref"));
  const fromRef = opaqueRef(query.get("from_ref"));
  if (ref === undefined || fromRef === undefined) return { kind: "refused", reason: ENTRY_REF_REFUSED };
  /* `Discuss this run` (04_PORTAL_WIRING §8.4): a Research screen holds a run, not a session. Only 01 cold opens from one, the state 00 `Discuss a run` already hands it. */
  const run = opaqueRef(query.get("run"));
  if (run === undefined) return { kind: "refused", reason: ENTRY_REF_REFUSED };
  /* S12-P29 (R3, R4): an alpha selects on the cold 06 and 05; a session named by `ref` already has its own. */
  const alpha = opaqueRef(query.get("alpha"));
  if (alpha === undefined) return { kind: "refused", reason: ENTRY_REF_REFUSED };
  const carried = {
    ...(run !== null && target === "ai_native_start" ? { discussRun: run } : {}),
    ...(alpha !== null && ref === null && (target === "ai_native_next" || target === "ai_native_read") ? { entryAlpha: alpha } : {}),
    /* W3A (QF-05-14): a session's 05 takes the run the origin named as an offer (A3 §7.6 `returned_run_ref`); the session's own pins stay. */
    ...(run !== null && ref !== null && target === "ai_native_read" ? { returnedRun: run } : {}),
  };
  const path = resolveNavigationTarget(target, ref);
  if (path === null) return { kind: "refused", reason: ENTRY_REF_REQUIRED };
  const from = query.get("from");
  if (from === null || from === "") return { kind: "open", path, returnContext: null, ignoredOrigin: null, ...carried };
  if (!isOrigin(from)) return { kind: "open", path, returnContext: null, ignoredOrigin: from, ...carried };
  return returnLinkOf({ origin: from, ref: fromRef }) === null
    ? { kind: "open", path, returnContext: null, ignoredOrigin: from, ...carried }
    : { kind: "open", path, returnContext: { origin: from, ref: fromRef }, ignoredOrigin: null, ...carried };
}

/** The link a Research screen puts on a shared object: the query `resolveEntry` reads, every id percent-encoded. `run` opens 01 with that run on its first Send (or, with a session `ref`, is offered on 05); `alpha` opens a cold 06 or 05 with that alpha selected. */
export function aiNativeEntryPath(target: EntryTarget, refs: { ref?: string | null; run?: string | null; alpha?: string | null; from?: ReturnOrigin; fromRef?: string | null } = {}): string {
  const query = new URLSearchParams({ target });
  if (refs.ref) query.set("ref", refs.ref);
  if (refs.run) query.set("run", refs.run);
  if (refs.alpha) query.set("alpha", refs.alpha);
  if (refs.from) query.set("from", refs.from);
  if (refs.fromRef) query.set("from_ref", refs.fromRef);
  return `${AI_NATIVE_ROOT}/enter?${query.toString()}`;
}

/** What the Research links say they do (S12-P29). */
export const ENTRY_LINK_TITLES = {
  discuss_run: "opens 01 Start Research with this run · nothing is created until your first Send · the server checks access then",
  next_version: "opens 06 Next Version with this alpha selected · pick the version there · no session is created",
  read_results: "opens 05 Read Results with this alpha's runs · pick a session or a run there · no session is created",
} as const;

/** The alpha an entry selected on a cold 06 or 05, re-checked on every read like the return context. */
export function entryAlphaOf(state: unknown): string | null {
  if (state === null || typeof state !== "object") return null;
  const carried = (state as { entry_alpha_ref?: unknown }).entry_alpha_ref;
  return typeof carried === "string" ? opaqueRef(carried) ?? null : null;
}

/**
 * A3-G F48: the evidence locator a finding cites, `<run>@<revision or UNREVISIONED>#<lane>/<registry>/<metric>` (the S9-F12 grammar).
 * It travels inside `return_context` (the only entry state the Hub's own history writes keep) and is re-checked on every read.
 */
export interface CitedEvidence {
  evidence_ref: string;
  run_id: string;
  revision: string;
  lane: string;
  registry: string;
  metric: string;
}

const EVIDENCE_REF = /^([^@#/\s]{1,256})@([^@#/\s]{1,128})#([^@#/\s]{1,64})\/([^@#/\s]{1,64})\/([^@#/\s]{1,128})$/;

export function parseEvidenceRef(ref: unknown): CitedEvidence | null {
  if (typeof ref !== "string" || ref.length > 200) return null;
  const match = EVIDENCE_REF.exec(ref);
  if (match === null) return null;
  return { evidence_ref: ref, run_id: match[1]!, revision: match[2]!, lane: match[3]!, registry: match[4]!, metric: match[5]! };
}

/** The locator a Hub entry was opened with, when the finding had one; null on a cold URL or a finding with no metric locator. */
export function citedEvidenceOf(state: unknown): CitedEvidence | null {
  if (state === null || typeof state !== "object") return null;
  const carried = (state as { return_context?: { cited?: unknown } | null }).return_context;
  if (carried === null || typeof carried !== "object") return null;
  return parseEvidenceRef((carried as { cited?: unknown }).cited);
}

/** What a finding's open button says it does when the finding names no metric locator (F48 fallback). */
export const NO_METRIC_LOCATOR = "this finding names no metric locator · the Hub opens at the run's head";

/** The return context carried in history state, re-checked on every read (state is not trusted either). */
export function returnContextOf(state: unknown): ReturnContext | null {
  if (state === null || typeof state !== "object") return null;
  const carried = (state as { return_context?: unknown }).return_context;
  if (carried === null || typeof carried !== "object") return null;
  const { origin, ref } = carried as { origin?: unknown; ref?: unknown };
  if (!isOrigin(origin)) return null;
  const opaque = typeof ref === "string" ? opaqueRef(ref) : ref === null || ref === undefined ? null : undefined;
  return opaque === undefined ? null : { origin, ref: opaque };
}

/** The Research screens a link leaves AI Native for: what `useResolveNavigation` hands the return context to. */
export const RESEARCH_TARGETS: readonly NavigationTargetKey[] = [
  "evidence_hub",
  "split_detail",
  "search_detail",
  "freeze_detail",
  "execute_replay",
  "run_report",
  "release_candidate",
  "run_progress",
  "run_overview_legacy",
  "run_library",
  "new_run",
  "alpha_import",
  "research_compare",
  "attempt_lineage",
  "engine_atlas",
];

/** Each focus route and the origin that names it; the session id, when the route has one, is the ref. Most specific first. */
const FOCUS_ORIGINS: ReadonlyArray<readonly [string, ReturnOrigin]> = [
  [`${AI_NATIVE_START}`, "ai_native_session"],
  [`${AI_NATIVE_ROOT}/s/:ref`, "ai_native_session"],
  [`${AI_NATIVE_WRITE}/:ref?`, "ai_native_write"],
  [`${AI_NATIVE_REFINE}/:ref?`, "ai_native_refine"],
  [`${AI_NATIVE_VERIFY}/:ref?`, "ai_native_verify"],
  [`${AI_NATIVE_READ}/:ref?`, "ai_native_read"],
  [`${AI_NATIVE_NEXT}/:ref?`, "ai_native_next"],
  [AI_NATIVE_ROOT, "ai_native_loop"],
];

/** The focus at `pathname` as a return context (spec 04_PORTAL_WIRING §8.3), or null outside the module. Opaque ids stay opaque: the router reads them back. */
export function returnContextAt(pathname: string): ReturnContext | null {
  for (const [path, origin] of FOCUS_ORIGINS) {
    const match = matchPath(path, pathname);
    if (match) return { origin, ref: match.params.ref ?? null };
  }
  return null;
}

/** `Back to <origin>` for an accepted context; null when the origin needs an id it was not given. */
export function returnLinkOf(context: ReturnContext | null): { path: string; label: string; title: string } | null {
  if (context === null) return null;
  const origin = RETURN_ORIGINS[context.origin];
  const path = origin.build(context.ref);
  if (path === null) return null;
  return { path, label: `Back to ${origin.label}`, title: `returns to ${origin.label}${context.ref ? ` · ${context.ref}` : ""} · the entry's origin · nothing is carried back` };
}

/*
 * A3 §7.6 (DX-339 return path): a run screen reached from an AI Native focus (New Run → Run Progress → Evidence Hub)
 * hands its run back on `Back to <focus>`, as history state like the return context. It is a proposal the focus shows,
 * never a pin: the session pins it only when the person says so, through its own `context.update`, and the server
 * checks access then. A Research origin (the reader came from Research) is not handed a run.
 */

/** The `Back to <focus>` of a run screen: the return link plus the run it hands back, or null when the origin is not an AI Native focus. */
export function returnLinkWithRun(context: ReturnContext | null, runId: string): { path: string; label: string; title: string; state: { returned_run_ref: string } } | null {
  const back = returnLinkOf(context);
  const run = opaqueRef(runId);
  if (back === null || context === null || !context.origin.startsWith("ai_native_") || !run) return null;
  return { ...back, title: `returns to ${RETURN_ORIGINS[context.origin].label}${context.ref ? ` · ${context.ref}` : ""} with run ${run} · nothing is pinned until you pin it there`, state: { returned_run_ref: run } };
}

/** The run a Research screen handed back, re-checked like every other carried id; null when none. */
export function returnedRunOf(state: unknown): string | null {
  if (state === null || typeof state !== "object") return null;
  const carried = (state as { returned_run_ref?: unknown }).returned_run_ref;
  return typeof carried === "string" ? opaqueRef(carried) ?? null : null;
}
