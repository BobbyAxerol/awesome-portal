/**
 * AI Native Loop — "unsaved edits on 02 are not part of this check" (S12-P7,
 * DX-335; walk-through #7).
 *
 * 03 Check candidate, 04 Check plan and 06 read the saved head of a draft.
 * When this tab keeps an unsaved buffer of that draft (`state/sourceBuffer`),
 * the screen says so above its work, names the revision the buffer was opened
 * on and the head it reads, and offers 02 Write, where Save runs. It never
 * blocks the step, saves, or sends the buffer.
 */

import { OpenFocusButton } from "../shell/LibraryDialog";
import { unsavedBufferLine, useSourceBuffer } from "../state/sourceBuffer";

export function UnsavedBufferNotice({
  actor,
  draftId,
  headRevisionId,
  reads,
  sessionId,
}: {
  actor: string;
  /** The draft whose saved head this screen reads, or null (nothing to say). */
  draftId: string | null;
  headRevisionId: string | null;
  /** What reads the head (`Check candidate`, `Check plan`…). */
  reads: string;
  sessionId: string | null;
}) {
  const buffer = useSourceBuffer(actor, draftId);
  const line = unsavedBufferLine(buffer, reads, headRevisionId);
  if (line === null) return null;
  return (
    <div className="an-banner" role="status" data-unsaved-buffer-notice>
      <span className="an-chip gold dash">unsaved · local buffer</span>
      <span className="mono" style={{ fontSize: 10.5 }}>
        {line}
      </span>
      <OpenFocusButton label="Save on 02 Write" target="ai_native_write" sessionRef={sessionId} does="opens 02 Write on this session · the editor restores the unsaved buffer · Save writes a new revision" />
    </div>
  );
}
