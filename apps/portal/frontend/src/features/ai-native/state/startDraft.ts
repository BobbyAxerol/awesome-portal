/**
 * AI Native Loop — the Start entries of 01 (spec 01 §5 `Use template` / `Start
 * from template · SMA regime`, `Start blank` / `Blank file`, `Open existing
 * alpha`; S12-P24, QF-01-07, F32).
 *
 * The click is the request: `drafts.create` (`POST /drafts`) with the origin
 * the entry names, gated by the server's own row (the snapshot's, or the
 * cold-entry read before a session). 02 then opens on the draft the server
 * answered: the id travels as history state (`WriteEntryState`), so a reload
 * of 02 reads the same draft. With a session a pinned DRAFT would win the
 * draft axis, so the new draft takes its pin first (the rule of 02's
 * `createDraft`, QF-02-33).
 *
 * `Open existing alpha` is a picker on 01: a workspace draft is opened as it
 * is (`context.update` with a session, nothing written without one), a
 * registered version opens as a child draft (its bytes stay immutable).
 *
 * What this never does: show a draft the server did not answer, create a
 * session, or open 02 after a refusal.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { findAffordance } from "../api/actionDispatcher";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { draftsApi } from "../api/draftsClient";
import type { ActionAffordance, AiNativeDraft, AiNativeDraftOriginRequest } from "../api/types";
import type { WriteEntryState } from "../routes";
import { coldEntryOf, draftKeys, isTransit, useColdEntry, useIntentKeys } from "./drafts";
import { useResolveNavigation } from "./navigation";
import { asPolled } from "./useAnalysis";
import { usePinWorkingDraft } from "./workingDraft"; // S12-A3I
import { useWorkspace } from "./WorkspaceStore";

export const START_TEMPLATE = "Start from template · SMA regime";
export const USE_TEMPLATE = "Use template";
export const BLANK_FILE = "Blank file";
export const START_BLANK = "Start blank";
export const OPEN_EXISTING = "Open existing alpha";
/** A4 T_FIX (F91): with a session, the entries wait for that session's own `drafts.create` row; the cold-entry row is for no session. */
export const START_LOADING_REASON = "the session snapshot has not offered drafts.create yet";

export interface StartDraft {
  /** The server's `drafts.create` row, or null when it offers none. */
  affordance: ActionAffordance | null;
  /** F91: the typed reason while a session's snapshot is on its way (the entries are disabled, nothing is created unpinned). */
  loadingReason: string | null;
  /** The entry whose request is in flight. */
  busy: string | null;
  refusal: string | null;
  create: (origin: AiNativeDraftOriginRequest, label: string) => Promise<void>;
  openDraft: (draft: AiNativeDraft) => Promise<void>;
}

export function useStartDraft(): StartDraft {
  const workspace = useWorkspace();
  const { actor, workspaceKey, sessionId, snapshot } = workspace;
  const client = useQueryClient();
  const keys = useIntentKeys();
  const go = useResolveNavigation();
  /* A4 T_FIX (F91, closing 9 on c969b788): with a session the cold-entry row is not the gate. The composer is drawn before the
     session snapshot answers; a click on an entry gated by the cold-entry row in that window created the draft and could not pin
     it ("not pinned · the session is still loading"), so 02 never opened. The entries now read the session's row only, and say why
     they wait. */
  const awaitingSnapshot = sessionId !== null && snapshot === null;
  const coldEntry = coldEntryOf(useColdEntry(actor, workspaceKey, sessionId === null).data?.body ?? null);
  const actions = snapshot ? snapshot.available_actions : sessionId === null ? coldEntry?.available_actions ?? null : null;
  const [busy, setBusy] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  /* S12-A3I (owner's demo): every draft an entry opens is pinned as the session's DRAFT, a first draft included (`workingDraft.ts`). */
  const pinOver = usePinWorkingDraft();

  const open = useCallback(
    async (draftId: string, label: string) => {
      if (sessionId !== null) void workspace.refetchSnapshot(); // the draft axis moved; 02 reads the new one
      const state: WriteEntryState = { start_draft_id: draftId };
      const outcome = await go("ai_native_write", sessionId, { state });
      if (outcome.kind === "refused") setRefusal(`${label} · not opened · ${draftId} · ${outcome.reason}`);
    },
    [go, sessionId, workspace],
  );

  const create = useCallback(
    async (origin: AiNativeDraftOriginRequest, label: string) => {
      if (busy !== null) return;
      const intent = `start:${JSON.stringify(origin)}:${sessionId ?? "-"}`;
      setBusy(label);
      setRefusal(null);
      try {
        const written = await draftsApi.create({ origin, ...(sessionId ? { session_id: sessionId } : {}), idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        client.setQueryData(draftKeys.draft(actor, workspaceKey, written.body.draft_id), asPolled(written.body));
        const notPinned = await pinOver(written.body.draft_id);
        if (notPinned !== null) {
          setRefusal(`${label} · created ${written.body.draft_id} · not pinned · ${notPinned}`);
          return;
        }
        await open(written.body.draft_id, label);
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        const answer = toAiNativeRefusal(error);
        setRefusal(`${label} · not created · ${answer.code ? `${answer.code} · ` : ""}${answer.message}`);
      } finally {
        setBusy(null);
      }
    },
    [actor, busy, client, keys, open, pinOver, sessionId, workspaceKey],
  );

  const openDraft = useCallback(
    async (draft: AiNativeDraft) => {
      if (busy !== null) return;
      setBusy(OPEN_EXISTING);
      setRefusal(null);
      try {
        const notPinned = await pinOver(draft.draft_id);
        if (notPinned !== null) {
          setRefusal(`${OPEN_EXISTING} · not opened · ${draft.draft_id} · ${notPinned}`);
          return;
        }
        await open(draft.draft_id, OPEN_EXISTING);
      } finally {
        setBusy(null);
      }
    },
    [busy, open, pinOver],
  );

  return { affordance: actions ? findAffordance(actions, "drafts.create") : null, loadingReason: awaitingSnapshot ? START_LOADING_REASON : null, busy, refusal, create, openDraft };
}
