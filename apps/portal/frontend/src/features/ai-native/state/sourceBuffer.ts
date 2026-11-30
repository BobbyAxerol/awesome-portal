/**
 * AI Native Loop — the unsaved source buffer of one draft, kept for this tab
 * (S12-P7, DX-335; walk-through #7; spec 02 §10 "Unsaved buffer is local
 * with an indicator").
 *
 * An edit on 02 that is not saved yet must not vanish when the reader clicks
 * another step: the editor keeps its dirty buffer here, keyed by actor and
 * draft, together with the revision it was opened from (the CAS base of the
 * next save), and restores it on return with the same `unsaved · local
 * buffer` state. 03 / 04 / 06 read it only to say that these edits are not
 * part of what they check.
 *
 * Same rules as the composer drafts (`ai-native:draft:<actor>:…`): the key
 * starts `ai-native:` with the actor third, so `clearAiNativeStorage` drops
 * it on logout or an identity change; storage that throws keeps the buffer in
 * the page only.
 *
 * What this module never does: send the buffer anywhere, save it, merge it
 * with another buffer, or claim the server holds it. The saved head is the
 * only authority; this is a convenience copy of text the reader typed.
 */

import { useEffect, useState } from "react";

/** The revision a buffer was opened from (the same shape as the editor's `SourceEditorRevision`). */
export interface SourceBufferBase {
  revision_id: string;
  source_text: string;
  source_digest: string;
}

export interface StoredSourceBuffer {
  base: SourceBufferBase;
  text: string;
}

/** The words 03 / 04 / 06 say while the session's draft has an unsaved buffer. */
export const UNSAVED_NOT_CHECKED = "unsaved edits on 02 are not part of this check · save them first";

const CHANGED = "ai-native:source-buffer-changed";

export function sourceBufferKey(actor: string, draftId: string): string {
  return `ai-native:source-buffer:${actor}:${draftId}`;
}

function isBase(value: unknown): value is SourceBufferBase {
  const base = value as Partial<SourceBufferBase> | null;
  return typeof base === "object" && base !== null && typeof base.revision_id === "string" && typeof base.source_text === "string" && typeof base.source_digest === "string";
}

/** The kept buffer of this draft, or null (none kept, unreadable, or not this module's shape). */
export function readSourceBuffer(actor: string, draftId: string | null): StoredSourceBuffer | null {
  if (draftId === null) return null;
  try {
    const raw = window.sessionStorage.getItem(sourceBufferKey(actor, draftId));
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSourceBuffer>;
    return isBase(parsed.base) && typeof parsed.text === "string" && parsed.text !== parsed.base.source_text ? { base: parsed.base, text: parsed.text } : null;
  } catch {
    return null;
  }
}

/** Keeps `text` opened on `base`; a buffer equal to its base is not unsaved, so its copy is removed. */
export function writeSourceBuffer(actor: string, draftId: string, base: SourceBufferBase, text: string): void {
  try {
    const key = sourceBufferKey(actor, draftId);
    const before = window.sessionStorage.getItem(key);
    if (text === base.source_text) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify({ base: { revision_id: base.revision_id, source_text: base.source_text, source_digest: base.source_digest }, text }));
    if (before !== window.sessionStorage.getItem(key)) window.dispatchEvent(new CustomEvent(CHANGED, { detail: key }));
  } catch {
    /* storage unavailable: the buffer lives in this page only */
  }
}

/** Removes the tab copy of this draft (its text was saved as a revision). */
export function dropSourceBuffer(actor: string, draftId: string): void {
  try {
    const key = sourceBufferKey(actor, draftId);
    if (window.sessionStorage.getItem(key) === null) return;
    window.sessionStorage.removeItem(key);
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: key }));
  } catch {
    /* storage unavailable: nothing was kept */
  }
}

/**
 * The kept buffer of the session's draft, re-read when an editor of this tab
 * changes it (03 draws the editor and the notice on one page).
 */
export function useSourceBuffer(actor: string, draftId: string | null): StoredSourceBuffer | null {
  const [buffer, setBuffer] = useState(() => readSourceBuffer(actor, draftId));
  useEffect(() => {
    setBuffer(readSourceBuffer(actor, draftId));
    if (draftId === null) return undefined;
    const key = sourceBufferKey(actor, draftId);
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) setBuffer(readSourceBuffer(actor, draftId));
    };
    window.addEventListener(CHANGED, onChange);
    return () => window.removeEventListener(CHANGED, onChange);
  }, [actor, draftId]);
  return buffer;
}

/** `unsaved · local buffer on <dr> · …not part of this check… · <what> reads the saved <head>`, or null without a kept buffer. */
export function unsavedBufferLine(buffer: StoredSourceBuffer | null, reads: string, headRevisionId: string | null): string | null {
  if (buffer === null) return null;
  return `unsaved · local buffer on ${buffer.base.revision_id} · ${UNSAVED_NOT_CHECKED} · ${reads} reads the saved ${headRevisionId ?? "head"}`;
}
