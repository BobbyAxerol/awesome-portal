/**
 * AI Native Loop — the entry resolver route (`ai-native/enter`, S11-A1,
 * BR-09 / BR-18 / BR-86 AI side).
 *
 * Reads the entry query once, opens the allowlisted AI Native screen with the
 * accepted return context in history state (replace, so Back skips this hop)
 * or draws one refusal with the Loop Map link. It reads nothing from the
 * server and creates nothing.
 */

import { Link, Navigate, useSearchParams } from "react-router-dom";

import { AI_NATIVE_ROOT } from "../routes";
import { resolveEntry } from "../state/returnContext";

export function EntryResolver() {
  const [query] = useSearchParams();
  const entry = resolveEntry(query);
  if (entry.kind === "open") {
    const state = {
      ...(entry.returnContext ? { return_context: entry.returnContext } : {}),
      ...(entry.discussRun !== undefined ? { discuss_run_ref: entry.discussRun } : {}),
      ...(entry.entryAlpha !== undefined ? { entry_alpha_ref: entry.entryAlpha } : {}),
      ...(entry.returnedRun !== undefined ? { returned_run_ref: entry.returnedRun } : {}), // W3A (QF-05-14)
    };
    return <Navigate to={entry.path} replace state={Object.keys(state).length > 0 ? state : null} />;
  }
  return (
    <div className="an-root an-map" data-entry-refused>
      <div className="an-banner" role="alert">
        <span className="an-chip gold">entry not opened</span>
        <span className="mono">{entry.reason}</span>
        <Link to={AI_NATIVE_ROOT} className="an-btn quiet">
          Loop Map
        </Link>
      </div>
    </div>
  );
}
