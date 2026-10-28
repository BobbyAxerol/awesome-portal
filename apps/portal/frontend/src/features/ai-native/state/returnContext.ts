/**
 * AI Native Loop — entry resolver and return context, AI Native side of
 * BR-09 / BR-18 / BR-19 / BR-86 (S11-A1).
 *
 * A protected screen (Journey card, Feature Registry entry, Research run
 * screens) can open AI Native through one module route,
 * `/research/quantbt/ai-native/enter?target=<key>&ref=<id>&from=<origin>&from_ref=<id>`.
 * The target key must be one of the AI Native screens below and the origin
 * one of the existing routes below: a key outside either list opens nothing
 * (the browser never builds a route from a string it was sent, 00-A09). The
 * accepted origin travels as history state and draws `Back to <origin>` in
 * the shell; ids stay opaque and are only percent-encoded by the route
 * builders.
 *
 * What this module never does: pin a run, create a session or read anything.
 * The protected hooks that would link here are proposals (S11_A1_ASBUILT).
 */

import { QUANTBT_ROOT } from "../../quantbt/routes";
import { NAVIGATION_TARGETS, resolveNavigationTarget } from "../routes";

/** The AI Native screens an entry may open (target keys of `NAVIGATION_TARGETS`). */
export const ENTRY_TARGETS = ["ai_native_loop", "ai_native_start", "ai_native_session", "ai_native_read", "ai_native_write", "ai_native_refine", "ai_native_verify", "ai_native_next"] as const;
export type EntryTarget = (typeof ENTRY_TARGETS)[number];

/** The origins a return link may name: existing routes only, each with the words of its link. */
export const RETURN_ORIGINS = {
  quantbt: { label: "QuantBT", build: () => QUANTBT_ROOT },
  evidence_hub: { label: "Evidence Hub", build: (ref: string | null) => NAVIGATION_TARGETS.evidence_hub(ref) },
  execute_replay: { label: "Execute Replay", build: (ref: string | null) => NAVIGATION_TARGETS.execute_replay(ref) },
  run_progress: { label: "Run Progress", build: (ref: string | null) => NAVIGATION_TARGETS.run_progress(ref) },
  run_library: { label: "Run Library", build: () => NAVIGATION_TARGETS.run_library() },
  alpha_import: { label: "Alpha Import", build: () => NAVIGATION_TARGETS.alpha_import() },
  new_run: { label: "New Run", build: () => NAVIGATION_TARGETS.new_run() },
  /* S12-P4A (QF-05-14): 05 opens 06 Lineage (and Research screens) carrying itself as the origin; Back returns to 05 on that session. */
  ai_native_read: { label: "05 Read", build: (ref: string | null) => NAVIGATION_TARGETS.ai_native_read(ref) },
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
  | { kind: "open"; path: string; returnContext: ReturnContext | null; ignoredOrigin: string | null }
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
  const path = resolveNavigationTarget(target, ref);
  if (path === null) return { kind: "refused", reason: ENTRY_REF_REQUIRED };
  const from = query.get("from");
  if (from === null || from === "") return { kind: "open", path, returnContext: null, ignoredOrigin: null };
  if (!isOrigin(from)) return { kind: "open", path, returnContext: null, ignoredOrigin: from };
  return returnLinkOf({ origin: from, ref: fromRef }) === null
    ? { kind: "open", path, returnContext: null, ignoredOrigin: from }
    : { kind: "open", path, returnContext: { origin: from, ref: fromRef }, ignoredOrigin: null };
}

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

/** `Back to <origin>` for an accepted context; null when the origin needs an id it was not given. */
export function returnLinkOf(context: ReturnContext | null): { path: string; label: string; title: string } | null {
  if (context === null) return null;
  const origin = RETURN_ORIGINS[context.origin];
  const path = origin.build(context.ref);
  if (path === null) return null;
  return { path, label: `Back to ${origin.label}`, title: `returns to ${origin.label}${context.ref ? ` · ${context.ref}` : ""} · the entry's origin · nothing is carried back` };
}
