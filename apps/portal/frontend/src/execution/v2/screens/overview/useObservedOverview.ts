/**
 * One Core Observed read for the Overview (`getObservedOverview`), only when the build names `observed` (the caller passes `enabled`).
 * One read on open and on Refresh (the nonce), never polled. Typed refusals degrade to `hidden` with no text: lane off (404), workspace
 * miss (404) and SCOPED_V2 (409) leave today's `Not published` wording; `access_changed` (409) is re-read once, then hidden, and
 * transient 503 lease/authority errors retry once after 250ms, then hide (other 503s such as `CAPABILITY_UNAVAILABLE` hide immediately).
 * Anything else is `hidden` too: an Observed fallback that cannot be read must not add error copy to a page that works without it.
 */
import { useEffect, useRef, useState } from "react";

import type { ExecutionApi } from "../../../api/ports";
import { classifyObservedFailure, type ObservedOverview, type ObservedOverviewEnvironment } from "../../readers/observedOverview";

export type ObservedReadState =
  | { phase: "idle" }
  | { phase: "loading"; last: ObservedOverview | null }
  | { phase: "hidden" }
  | { phase: "ready"; value: ObservedOverview };

const TRANSIENT_OBSERVED_503_CODES = new Set([
  "ACCESS_RETRY_REQUIRED",
  "EXECUTION_READ_AUTHORITY_UNAVAILABLE",
  "EXECUTION_READ_SCOPE_LIMIT",
]);

export function useObservedOverview(api: ExecutionApi, enabled: boolean, environment: ObservedOverviewEnvironment | null, nonce: number): ObservedReadState {
  const [state, setState] = useState<ObservedReadState>({ phase: "idle" });
  const lastEnv = useRef<{ env: ObservedOverviewEnvironment | null; value: ObservedOverview | null }>({ env: null, value: null });
  useEffect(() => {
    if (!enabled || environment === null || typeof api.getObservedOverview !== "function") {
      lastEnv.current = { env: null, value: null };
      setState({ phase: "idle" });
      return undefined;
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const sameEnv = lastEnv.current.env === environment;
    const keep = sameEnv ? lastEnv.current.value : null;
    if (!sameEnv) lastEnv.current = { env: environment, value: null };
    setState({ phase: "loading", last: keep });
    const run = async (retry: boolean): Promise<void> => {
      let result;
      try { result = await api.getObservedOverview({ environment }); } catch { if (!cancelled) setState({ phase: "hidden" }); return; }
      if (cancelled) return;
      if (result.ok) {
        lastEnv.current = { env: environment, value: result.value };
        setState({ phase: "ready", value: result.value });
        return;
      }
      if (retry && classifyObservedFailure(result) === "access_changed") { await run(false); return; }
      if (retry && result.httpStatus === 503 && result.code !== undefined && TRANSIENT_OBSERVED_503_CODES.has(result.code)) {
        retryTimer = setTimeout(() => {
          if (!cancelled) void run(false);
        }, 250);
        return;
      }
      setState({ phase: "hidden" });
    };
    void run(true);
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, [api, enabled, environment, nonce]);
  return state;
}
