/**
 * A3-G (A3 §12.1 B4, B1; findings F57, F58) · the two reads that decide how a
 * screen outside AI Native offers an entry into it.
 *
 *  - Availability (`aiNativeAvailabilityGetV1`): whether the server serves AI
 *    Native right now. The sidebar, the command palette, the Journey cards and
 *    a deep link read it, so none of them invites into a module the server
 *    refuses without saying why. One read per tab every 30 s at most, shared.
 *  - Run origins (`aiNativeRunOriginsGetV1`): which runs of a Run Library page
 *    an AI Native command admitted, and the session when the reader owns it.
 *    One read per page, never one per run.
 *
 * Neither is react-query: both are read from screens (the shell rail, the
 * Research routes) that do not sit under the AI Native providers, and a read
 * that is not answered is `unknown` / `not read`, never "available" or "not
 * AI Native". Nothing here grants anything: every AI Native route keeps its
 * own gate and session checks.
 */

import { useEffect, useState } from "react";

import { AI_NATIVE_API } from "../api/aiNativeClient";
import type { AiNativeAvailability, AiNativeRunOrigin } from "../api/types";

export type AiNativeAvailabilityView =
  | { state: "loading" }
  | { state: "available" }
  | { state: "unavailable"; reason: NonNullable<AiNativeAvailability["reason_code"]>; words: string }
  | { state: "unknown"; words: string };

/** What each state says where an entry is drawn (shell title, Journey card, deep link). */
export const AVAILABILITY_WORDS = {
  AI_NATIVE_NOT_ENABLED: "AI Native is switched off on this server (FEATURE_AI_NATIVE). An operator has to turn it on; your workspace and access are not the cause.",
  AI_NATIVE_RUNTIME_OFF: "AI Native is paused on this server by its runtime off switch. An operator turns it back on without a restart; your workspace and access are not the cause.",
  unknown: "Whether AI Native serves right now was not read; the module says so when you open it if it is off.",
} as const;

const AVAILABILITY_PATH = `${AI_NATIVE_API}/availability`;
export const AVAILABILITY_TTL_MS = 30_000;

let cached: { at: number; view: Promise<AiNativeAvailabilityView> } | null = null;

function isAvailabilityBody(value: unknown): value is AiNativeAvailability {
  if (value === null || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  return body.schema_version === "ai_native.availability.v1" && body.feature_id === "AI_NATIVE_LOOP"
    && ((body.state === "AVAILABLE" && body.reason_code === null)
      || (body.state === "UNAVAILABLE" && (body.reason_code === "AI_NATIVE_NOT_ENABLED" || body.reason_code === "AI_NATIVE_RUNTIME_OFF")));
}

async function fetchAvailability(): Promise<AiNativeAvailabilityView> {
  const unknown = { state: "unknown", words: AVAILABILITY_WORDS.unknown } as const;
  try {
    const response = await fetch(AVAILABILITY_PATH, { credentials: "same-origin", headers: { accept: "application/json" } });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok && isAvailabilityBody(body)) {
      return body.reason_code === null ? { state: "available" } : { state: "unavailable", reason: body.reason_code, words: AVAILABILITY_WORDS[body.reason_code] };
    }
    /* A server that gates this route with the module answers the gate's own code: the same fact, said by the guard. */
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    if (response.status === 404 && code === "AI_NATIVE_NOT_ENABLED") {
      return { state: "unavailable", reason: "AI_NATIVE_NOT_ENABLED", words: AVAILABILITY_WORDS.AI_NATIVE_NOT_ENABLED };
    }
    return unknown; // 401, an older server without the route, a malformed body: not read
  } catch {
    return unknown;
  }
}

/** One shared read, at most every AVAILABILITY_TTL_MS. */
export function readAiNativeAvailability(now = Date.now()): Promise<AiNativeAvailabilityView> {
  if (cached === null || now - cached.at >= AVAILABILITY_TTL_MS) cached = { at: now, view: fetchAvailability() };
  return cached.view;
}

/** Tests only: forget the shared read. */
export function resetAiNativeAvailability(): void {
  cached = null;
}

/** `enabled` false (a screen with no AI Native entry on it yet): nothing is read and the view stays `loading`. */
export function useAiNativeAvailability(enabled = true): AiNativeAvailabilityView {
  const [view, setView] = useState<AiNativeAvailabilityView>({ state: "loading" });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void readAiNativeAvailability().then((next) => {
      if (live) setView(next);
    });
    return () => {
      live = false;
    };
  }, [enabled]);
  return view;
}

// ---------------------------------------------------------------- run origins (B1)

export type RunOriginsView =
  | { state: "loading" }
  | { state: "read"; byRun: ReadonlyMap<string, AiNativeRunOrigin> }
  | { state: "not-read"; words: string }
  /** A3-G F20: the screen names a workspace the AI Native session is not bound to; the server refused it (404). */
  | { state: "other-workspace"; words: string };

export const RUN_ORIGINS_NOT_READ = "AI Native origin not read: the AI Native experiments read did not answer for this page. Discuss this run still opens.";
export const RUN_ORIGINS_MAX = 50;
/** A3-G F20: AI Native is bound to the Portal session's workspace (DX-P2B-06), so a run listed in another one is not discussed there. */
export const RUN_ORIGINS_OTHER_WORKSPACE = "AI Native reads only your Portal session's workspace; this screen names another workspace, so this run cannot be discussed in AI Native (its reads there answer 404).";

/**
 * One read for a page of runs (at most 50, distinct, in order); the server's answer or `not-read`. `workspaceId` is
 * the Research screen's explicit scope: the server answers only for the Portal session's workspace, so another one is
 * a refusal (`not-read`), never another workspace's origins.
 */
export async function readRunOrigins(runIds: readonly string[], signal?: AbortSignal, workspaceId?: string): Promise<RunOriginsView> {
  const ids = [...new Set(runIds)].slice(0, RUN_ORIGINS_MAX);
  if (ids.length === 0) return { state: "read", byRun: new Map() };
  try {
    const scope = workspaceId ? `&workspace_id=${encodeURIComponent(workspaceId)}` : "";
    const response = await fetch(`${AI_NATIVE_API}/run-origins?run_ids=${ids.map(encodeURIComponent).join(",")}${scope}`,
      { credentials: "same-origin", headers: { accept: "application/json" }, signal });
    if (response.status === 404 && workspaceId) {
      /* A3-G F20: a named workspace that is not the session's is refused 404 (boundWorkspaceId); the module-off codes stay not-read. */
      const code = await response.json().then((body: { error?: { code?: unknown } } | null) => body?.error?.code, () => null);
      if (code !== "AI_NATIVE_NOT_ENABLED" && code !== "AI_NATIVE_EXPERIMENTS_NOT_ENABLED") return { state: "other-workspace", words: RUN_ORIGINS_OTHER_WORKSPACE };
    }
    if (!response.ok) return { state: "not-read", words: RUN_ORIGINS_NOT_READ };
    const body = (await response.json()) as { schema_version?: unknown; items?: unknown };
    if (body.schema_version !== "ai_native.run_origins.v1" || !Array.isArray(body.items)) return { state: "not-read", words: RUN_ORIGINS_NOT_READ };
    return { state: "read", byRun: new Map((body.items as AiNativeRunOrigin[]).map((item) => [item.run_id, item])) };
  } catch {
    return { state: "not-read", words: RUN_ORIGINS_NOT_READ };
  }
}

/** The origins of the runs on screen, re-read when the page's run ids change; nothing is read while AI Native is known to be off. */
export function useRunOrigins(runIds: readonly string[], availability: AiNativeAvailabilityView, workspaceId?: string): RunOriginsView {
  const key = runIds.join(",");
  const [view, setView] = useState<RunOriginsView>({ state: "loading" });
  const off = availability.state === "unavailable";
  useEffect(() => {
    if (off) {
      setView({ state: "not-read", words: RUN_ORIGINS_NOT_READ });
      return;
    }
    if (key === "") {
      /* W3A: no run on screen yet (a Lineage before its read answered): nothing to read, so no later update either. */
      setView({ state: "read", byRun: new Map() });
      return;
    }
    const controller = new AbortController();
    setView({ state: "loading" });
    void readRunOrigins(key.split(","), controller.signal, workspaceId).then((next) => {
      if (!controller.signal.aborted) setView(next);
    });
    return () => controller.abort();
  }, [key, off, workspaceId]);
  return view;
}
