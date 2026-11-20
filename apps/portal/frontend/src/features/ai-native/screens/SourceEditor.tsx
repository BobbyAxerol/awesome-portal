/**
 * AI Native Loop — source editor of one workspace revision (S4-A1, DX-130;
 * spec 02 §2 "Registered source, read-only", §10 "Unsaved buffer is local
 * with an indicator"; guide G:208-220 head CAS). Shared with screen 03
 * (S4-A2).
 *
 * SourceInput owns the viewport, line gutter, selection and undo history.
 * The buffer lives in this component and is never sent anywhere but through
 * `onSave`, which the screen binds to `drafts.save_revision` with
 * `expected_head_revision_id` = the revision this buffer was opened from
 * (CAS, DX-113). S12-P7 (DX-335, walk-through #7): with `bufferKey`, a dirty
 * buffer and its base revision are also kept for this tab
 * (`state/sourceBuffer`), so a step change never drops unsaved edits; the
 * editor restores them as `unsaved · local buffer`, and a Save or Reload
 * that makes the buffer equal its revision removes the copy.
 *
 * A 409 `DRAFT_HEAD_CONFLICT` answer keeps the buffer, prints the current
 * head the server named, and offers `Reload <dr>`; reloading is the user's
 * click, never automatic, and nothing is overwritten on the server.
 * Registered bytes are read-only (`read-only · registered bytes · edits open
 * a child draft`); the only way to change them is a child draft.
 *
 * What this file never does: save on its own, retry a save, merge two
 * buffers, compute a digest it then claims, or hold any authority in
 * browser storage (the tab copy is the reader's typing, never a revision).
 */

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";

import { SourceInput } from "../sourceInput/SourceInput";
import { dropSourceBuffer, readSourceBuffer, writeSourceBuffer } from "../state/sourceBuffer"; // S12-P7 (DX-335)

/** The revision whose exact bytes the editor opens (the head, or a registered version read-only). */
export interface SourceEditorRevision {
  /** `dr_…` of a workspace revision, or the id the read model gives a registered version. */
  revision_id: string;
  source_text: string;
  /** `sha256:<hex>` as published. */
  source_digest: string;
}

/** What one save attempt came back with; the screen maps the API answer onto it. */
export type SourceSaveOutcome =
  | { kind: "SAVED"; revisionId: string }
  | {
      kind: "CONFLICT";
      currentHeadRevisionId: string | null;
      currentHeadSeq: number | null;
      currentHeadDigest: string | null;
    }
  | { kind: "REFUSED"; code: string | null; message: string };

export interface SourceEditorProps {
  /** null = no source pinned (the editor says so and offers nothing). */
  revision: SourceEditorRevision | null;
  /** READ_ONLY for registered bytes (DX-118); EDIT for a workspace head the actor may write. */
  mode: "EDIT" | "READ_ONLY";
  /**
   * Save the buffer as a new revision on top of `expectedHeadRevisionId`
   * (`drafts.save_revision`). The editor never calls it twice for one click
   * and never retries; the caller keeps one idempotency key per intent.
   */
  onSave?: (sourceText: string, expectedHeadRevisionId: string) => Promise<SourceSaveOutcome>;
  /** The user asked for the current head after a conflict; the caller refetches. */
  onReloadHead?: () => void;
  /** Read-only mode: open a child draft (`drafts.create` origin PARENT_REVISION). */
  onBranch?: () => void;
  /** A block on Save that is not the editor's own (for example a flag off); shown as text. */
  saveBlockedReason?: string | null;
  /** S12-P4A: a block on `Branch to edit` (its `drafts.create` affordance absent or disabled); the button stays, disabled, with the reason. */
  branchBlockedReason?: string | null;
  /** Accessible name of the source textbox; default `Source`. */
  label?: string;
  /** Preferred visible rows outside a height-constrained dock. */
  rows?: number;
  /** S12-P7 (DX-335): keep a dirty buffer of this draft for this tab (EDIT mode only); the caller remounts the editor per draft. */
  bufferKey?: { actor: string; draftId: string } | null;
}

/** First 8 hex characters of a `sha256:` digest, for a mono chip (`sha256:03bd2225…`). */
export function shortDigest(digest: string | null | undefined): string {
  if (!digest) return "digest not published";
  const hex = digest.startsWith("sha256:") ? digest.slice(7) : digest;
  return `sha256:${hex.slice(0, 8)}…`;
}

function lineCount(text: string): number {
  if (text === "") return 1;
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n" || (text[i] === "\r" && text[i + 1] !== "\n")) lines++;
  }
  return lines;
}

interface Conflict {
  currentHeadRevisionId: string | null;
  currentHeadSeq: number | null;
  currentHeadDigest: string | null;
}

export function SourceEditor({
  revision: revisionProp,
  mode,
  onSave,
  onReloadHead,
  onBranch,
  saveBlockedReason = null,
  branchBlockedReason = null,
  label = "Source",
  rows = 14,
  bufferKey = null,
}: SourceEditorProps) {
  /* A caller that has not read the revision yet may pass undefined: the same as null. */
  const revision = revisionProp ?? null;
  const statusId = useId();
  // Deliberate document adoption, never keyed to revision_id or saving locks.
  const [inputReset, setInputReset] = useState(0);
  /* S12-P7 (DX-335): unsaved edits this tab kept for the draft come back with the revision they were opened on. */
  const keptCopy = () => {
    if (!bufferKey) return null;
    const stored = readSourceBuffer(bufferKey.actor, bufferKey.draftId);
    /* A copy whose text is already the revision's bytes was saved (the editor remounted around the save): nothing is unsaved. */
    if (stored !== null && revision !== null && stored.text === revision.source_text) {
      dropSourceBuffer(bufferKey.actor, bufferKey.draftId);
      return null;
    }
    return stored;
  };
  const [kept] = useState(() => (mode === "EDIT" ? keptCopy() : null));
  /* S12-P9 (DX-337, review #4): mounted READ_ONLY (the draft read in flight), the tab copy is read once the editor turns EDIT; until then nothing is written over it. */
  const restored = useRef(mode === "EDIT");
  /** The revision the buffer was opened from: the CAS base of the next save. */
  const [base, setBase] = useState<SourceEditorRevision | null>(kept?.base ?? revision);
  const [buffer, setBuffer] = useState<string>(kept?.text ?? revision?.source_text ?? "");
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [refusal, setRefusal] = useState<{ code: string | null; message: string } | null>(null);
  /** A revision id the buffer adopts when the read model returns it (after Save or Reload). */
  const [awaiting, setAwaiting] = useState<string | null>(null);
  /** S12-P9 (DX-338): why `awaiting` is set; after a Save, text typed before the saved head is read stays (only the base moves). */
  const awaitingFor = useRef<"save" | "reload" | null>(null);

  const dirty = base !== null && buffer !== base.source_text;
  const readOnly = mode === "READ_ONLY";

  // S12-P7 (DX-335): the tab copy follows the buffer; equal to its base (saved, reloaded, undone) it is removed.
  const bufferActor = bufferKey?.actor ?? null;
  const bufferDraft = bufferKey?.draftId ?? null;
  useEffect(() => {
    if (bufferActor === null || bufferDraft === null || readOnly || base === null) return;
    // S12-P9 (DX-337, review #4): the first EDIT render restores the tab copy; the write waits for the restored buffer.
    if (!restored.current) {
      restored.current = true;
      const copy = keptCopy();
      if (copy !== null && buffer === base.source_text) {
        setBase(copy.base);
        setBuffer(copy.text);
        setInputReset((value) => value + 1);
        return;
      }
    }
    writeSourceBuffer(bufferActor, bufferDraft, base, buffer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bufferActor, bufferDraft, readOnly, base, buffer]);

  // A new revision from the read model replaces a clean buffer; a dirty
  // buffer is kept until the user reloads (never overwritten silently).
  useEffect(() => {
    if (revision === null) {
      if (!dirty) {
        setBase(null);
        setBuffer("");
      }
      return;
    }
    const adopt =
      base === null ||
      (awaiting !== null && revision.revision_id === awaiting) ||
      (awaiting === null && !dirty && revision.revision_id !== base.revision_id) ||
      (revision.revision_id !== base.revision_id && revision.source_text === buffer); // the buffer's bytes are the new head: nothing is lost
    if (adopt) {
      setBase(revision);
      // S12-P9 (DX-338, recheck MEDIUM-1): the saved head arrived while the person kept typing: keep the newer text on the new base.
      const savedHead = awaiting !== null && revision.revision_id === awaiting && awaitingFor.current === "save";
      const keepTyped = savedHead && buffer !== revision.source_text;
      awaitingFor.current = null;
      if (!keepTyped) setBuffer(revision.source_text);
      // A save acknowledgement advances the CAS base, not the typing history.
      // Reload/external adoption must not let Undo resurrect discarded edits.
      if (!savedHead) setInputReset((value) => value + 1);
      setConflict(null);
      setRefusal(null);
      setAwaiting(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision?.revision_id, revision?.source_text, awaiting]);

  if (revision === null && base === null) {
    return (
      <div className="an-src-editor" data-source-editor="UNBOUND">
        <p className="an-src-status mono">source UNBOUND · no draft</p>
      </div>
    );
  }

  const headMoved = revision !== null && base !== null && revision.revision_id !== base.revision_id && dirty;
  const lines = lineCount(buffer);

  const save = async () => {
    if (!onSave || base === null || saving || !dirty) return;
    setSaving(true);
    setRefusal(null);
    try {
      const outcome = await onSave(buffer, base.revision_id);
      if (outcome.kind === "CONFLICT") {
        setConflict({
          currentHeadRevisionId: outcome.currentHeadRevisionId,
          currentHeadSeq: outcome.currentHeadSeq,
          currentHeadDigest: outcome.currentHeadDigest,
        });
      } else if (outcome.kind === "REFUSED") {
        setRefusal({ code: outcome.code, message: outcome.message });
      } else {
        setConflict(null);
        // The saved bytes become the base once the read model returns the new head.
        awaitingFor.current = "save";
        setAwaiting(outcome.revisionId);
        // S12-P7 (DX-335): the text is a revision now; the tab copy goes even if this editor unmounted meanwhile.
        if (bufferKey) dropSourceBuffer(bufferKey.actor, bufferKey.draftId);
      }
    } finally {
      setSaving(false);
    }
  };

  const reload = () => {
    // S12-P9 (DX-337, review #6): Reload drops the user's edits; the tab copy goes now, not when the head read returns.
    if (bufferKey) dropSourceBuffer(bufferKey.actor, bufferKey.draftId);
    const target = conflict?.currentHeadRevisionId ?? revision?.revision_id ?? null;
    if (revision !== null && (target === null || revision.revision_id === target)) {
      setBase(revision);
      setBuffer(revision.source_text);
      setInputReset((value) => value + 1);
      awaitingFor.current = null;
      setConflict(null);
      setAwaiting(null);
      return;
    }
    awaitingFor.current = "reload";
    setAwaiting(target);
    onReloadHead?.();
  };

  const saveReason = readOnly
    ? null
    : saveBlockedReason ?? (onSave ? (dirty ? null : "nothing to save · buffer equals the revision") : "save not offered here");
  const reloadTarget = conflict?.currentHeadRevisionId ?? revision?.revision_id ?? null;

  return (
    <div className="an-src-editor" data-source-editor={readOnly ? "READ_ONLY" : "EDIT"} data-dirty={dirty || undefined}>
      {readOnly ? (
        <div className="an-src-banner mono" role="note" data-read-only-banner>
          read-only · registered bytes · edits open a child draft
          {onBranch ? (
            <>
              <button
                type="button"
                className="an-btn quiet"
                onClick={onBranch}
                disabled={branchBlockedReason !== null}
                aria-describedby={branchBlockedReason !== null ? `${statusId}-branch` : undefined}
                title="opens a child draft · registered bytes stay immutable"
              >
                Branch to edit
              </button>
              {branchBlockedReason !== null ? (
                <span id={`${statusId}-branch`} className="an-reason" data-reason data-reason-kind="NOT_ENABLED">
                  Branch to edit · {branchBlockedReason}
                </span>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      <div className="an-src-bar">
        <span className="mono" data-source-base>
          {base ? `${base.revision_id} · ${shortDigest(base.source_digest)}` : "no revision"}
        </span>
        <span
          id={statusId}
          className={`an-chip ${dirty ? "gold dash" : "grey"}`}
          data-buffer-state={dirty ? "UNSAVED" : "SAVED"}
          title={dirty ? "unsaved buffer · kept in this tab only · Save writes a new revision" : "buffer equals the revision bytes"}
        >
          {readOnly ? "read-only" : dirty ? "unsaved · local buffer" : `saved · ${base?.revision_id ?? ""}`}
        </span>
        <span className="mono an-src-lines">{`${lines} lines`}</span>
        {readOnly ? null : (
          <span className="an-action">
            <button
              type="button"
              className="an-btn"
              disabled={saveReason !== null || saving}
              aria-busy={saving || undefined}
              aria-describedby={statusId}
              title={base ? `drafts.save_revision · new checkpoint on ${base.revision_id} (CAS) · not registered` : undefined}
              onClick={() => void save()}
            >
              Save
            </button>
            {saveReason !== null ? <span className="an-reason">{saveReason}</span> : null}
          </span>
        )}
      </div>
      {conflict ? (
        <div className="an-src-conflict" role="alert" data-head-conflict>
          <span className="mono">
            {`head moved · current ${conflict.currentHeadRevisionId ?? "head not named"}${
              conflict.currentHeadSeq !== null ? ` · seq ${conflict.currentHeadSeq}` : ""
            } · ${shortDigest(conflict.currentHeadDigest)} · your buffer is kept · nothing was overwritten`}
          </span>
          <button
            type="button"
            className="an-btn quiet"
            onClick={reload}
            title="replaces this buffer with the current head bytes · your unsaved edits are dropped"
          >
            {`Reload ${reloadTarget ?? "head"}`}
          </button>
        </div>
      ) : headMoved ? (
        <div className="an-src-conflict" role="status" data-head-moved>
          <span className="mono">{`head is now ${revision?.revision_id} · this buffer was opened on ${base?.revision_id} · Save will be refused (CAS)`}</span>
          <button type="button" className="an-btn quiet" onClick={reload} title="replaces this buffer with the current head bytes · your unsaved edits are dropped">
            {`Reload ${revision?.revision_id}`}
          </button>
        </div>
      ) : null}
      {refusal ? (
        <p className="an-src-refusal mono" role="alert" data-save-refusal={refusal.code ?? "UNKNOWN"}>
          {refusal.code ? `${refusal.code} · ${refusal.message}` : refusal.message}
        </p>
      ) : null}
      <div className="an-src-body" style={{ "--an-source-rows": rows } as CSSProperties}>
        <SourceInput
          value={buffer}
          onChange={setBuffer}
          label={label}
          describedBy={statusId}
          resetKey={inputReset}
          readOnly={readOnly || saving /* S12-P9 (DX-337, review #5): Save sends this buffer; nothing typed in flight is replaced by the saved head */}
        />
      </div>
    </div>
  );
}
