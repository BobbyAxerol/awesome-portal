/**
 * AI Native Loop — typed state boundaries, reusing the Research panel.
 *
 * A panel that has a `ResearchState` renders through `ResearchPanel`, the same
 * boundary every Research screen uses: the frame stays, the body says which
 * state it is in, and `stale`/`partial` keep their content underneath. This
 * module adds no second state vocabulary.
 *
 * What these components never do: show the server's sentence as the headline
 * (it rides in the details disclosure), or offer an action on a withheld panel.
 */

import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { ResearchPanel } from "../../../research/ResearchPanel";
import type { ResearchState } from "../../../research/state";
import type { AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeRefusalState } from "../api/aiNativeRefusal";
import { AI_NATIVE_ROOT } from "../routes";

export function StateNotice({
  title,
  state,
  children,
  recovery,
  meta,
}: {
  title: string;
  state: ResearchState;
  children?: ReactNode;
  recovery?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <ResearchPanel title={title} state={state} recovery={recovery} meta={meta} minBodyHeight={40}>
      {children}
    </ResearchPanel>
  );
}

/** A lost compare-and-set: say what happened and offer a reload, keeping the reader's input. */
export function ReloadNotice({ refusal, onReload }: { refusal: AiNativeRefusal; onReload: () => void }) {
  return (
    <div className="an-banner" role="alert" data-reload-notice>
      <span className="an-chip gold">{refusal.code === "AI_NATIVE_INTERACTION_EXPIRED" /* S11-K2 */ ? "question expired" : refusal.conflict === "SUPERSEDED" ? "question superseded" : "context changed"}</span>
      <span>{refusal.message}</span>
      <button type="button" className="an-btn accent" onClick={onReload}>
        Reload session
      </button>
    </div>
  );
}

/** The module is switched off, or the session cannot be shown: one neutral page. */
export function NeutralUnavailable({ refusal, title }: { refusal: AiNativeRefusal; title: string }) {
  return (
    <div className="an-map">
      <StateNotice title={title} state={aiNativeRefusalState(refusal)}>
        {null}
      </StateNotice>
      {refusal.notEnabled ? null : (
        <span className="mono an-note">
          <Link to={AI_NATIVE_ROOT}>Back to the Loop Map</Link>
        </span>
      )}
    </div>
  );
}
