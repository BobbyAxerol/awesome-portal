/**
 * AI Native Loop — the session's analyses on 01 (S12-P30A, walk-through #6).
 *
 * Analysis cards live on 02 Write; 01 lists the session's analyses so a person
 * who started one here, or reads the session later, sees it exists and where
 * to open it. The rows are the server's list, newest first, verbatim.
 *
 * What this never does: draw a card, read a value, or show "none" for a list
 * it could not read. With analysis off (the flag's own refusal) it draws
 * nothing: no analysis can exist.
 */

import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import { OpenFocusButton } from "../shell/LibraryDialog";
import { analysisListOf, useRereadOnRevision, useSessionAnalyses } from "../state/useAnalysis";

export const ANALYSES_OPEN_LABEL = "Open on 02 Write";
export const ANALYSES_OPEN_DOES = "opens 02 Write on this session · analysis cards, code and results live there";

export function SessionAnalyses({ actor, workspaceKey, sessionId, revision }: { actor: string; workspaceKey: string; sessionId: string | null; /** The snapshot revision: a new one may add a row. */ revision: number | null }) {
  const read = useSessionAnalyses(actor, workspaceKey, sessionId);
  useRereadOnRevision(sessionId, revision, aiNativeKeys.analyses(actor, workspaceKey, sessionId ?? "@none")); // S12-A3 W3E (F76)
  if (sessionId === null) return null;
  const refusal = read.error ? toAiNativeRefusal(read.error) : null;
  if (refusal?.code === "AI_NATIVE_ANALYSIS_NOT_ENABLED") return null;
  const page = analysisListOf(read.data);
  if (refusal === null && (page === null || page.items.length === 0)) return null;
  return (
    <div className="an-msg" data-session-analyses>
      <div className="who">
        <span className="agent">analyses</span>
        {page ? <span>{page.complete ? `${page.items.length} in this session` : `${page.items.length} read · more exist`}</span> : null}
      </div>
      {refusal ? (
        <span className="mono an-reason" role="status">
          analyses · not read · {refusal.message}
        </span>
      ) : (
        <>
          {page?.items.map((item) => (
            <div key={item.analysis_id} className="an-kv" data-session-analysis={item.analysis_id}>
              <span className="v mono" title={item.question}>
                {item.analysis_id} · {item.kind} · {item.status} · {item.question}
              </span>
            </div>
          ))}
          <OpenFocusButton label={ANALYSES_OPEN_LABEL} target="ai_native_write" sessionRef={sessionId} does={ANALYSES_OPEN_DOES} />
        </>
      )}
    </div>
  );
}
