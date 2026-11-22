/**
 * AI Native Loop — S10-A1 · the user's profile writes shared by 05 and 06
 * (S10-B2: BR-33 acceptance, BR-84 core idea / invariants; DX-295).
 *
 * The agent writes AGENT / PROPOSED records only; the user promotes one with
 * `records.accept` or retracts it (S7 tombstone). The core idea and the
 * invariants are user drafts until one approval names them, against the core
 * revision the user read (CAS). Every write here is one POST per intent with
 * its own idempotency key; nothing is marked accepted or approved before the
 * server answers, and the profile is read again after every answer.
 *
 * What this module never does: accept a decision (that is 06's
 * `decisions.accept` with the profile revision), rewrite a record body, or
 * create a core entry the user did not type.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { memoryApi, memoryDetails } from "../api/aiNativeClient";
import { toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeCoreEntry, AiNativeObservation, AiNativeAssessment, AiNativeProfileCore } from "../api/types";
import { isTransit, useIntentKeys } from "./drafts";

/** The records `records.accept` may promote: an AGENT observation or assessment still PROPOSED (the server checks again). */
export type AcceptableRecord = AiNativeObservation | AiNativeAssessment;

/** Presentation only (409 RECORD_NOT_ACCEPTABLE decides): an AGENT proposal, not a decision, not retracted, not accepted yet. */
export function acceptable(record: { kind: string; review_status?: string; author?: { source: string }; retracted?: unknown; accepted?: unknown }): boolean {
  if (record.kind === "DECISION") return false;
  if (record.retracted || record.accepted) return false;
  return record.author?.source === "AGENT" && record.review_status === "PROPOSED";
}

/** `[SUY RA]` the acceptance words. */
export const ACCEPT_LABEL = "Accept proposal";
export const ACCEPT_TITLE = "records.accept · records this agent proposal as yours · the body is never rewritten · once per record";
export const ACCEPT_KEEP = "Keep as proposal";
export const AGENT_PROPOSAL = "agent proposal";

/** The row an accepted record keeps (DX-295: an append-only acceptance; the record reads RECORDED). */
export function acceptedText(accepted: { acceptance_id: string; actor_user_id: string; at_utc_ms: number }, at: (ms: number) => string): string {
  return `accepted · ${accepted.acceptance_id} · ${accepted.actor_user_id} · ${at(accepted.at_utc_ms)}`;
}

/* ------------------------------------------------------------------ core */

/** `[SUY RA]` the core words. */
export const CORE_HEAD = "core idea and invariants";
export const CORE_NOT_RECORDED = "NOT_RECORDED · no approved core yet";
export const CORE_APPROVE = "Approve core";
export const CORE_APPROVE_TITLE = "profile_core.approve · the selected core idea and invariants become the approved set · entries left out are superseded, never deleted";
export const CORE_ADD = "Save draft entry";
export const CORE_ADD_TITLE = "a draft is not a profile fact until an approval names it";
export const CORE_NO_TEXT = "write the entry first";
export const INVARIANTS_MAX = 16;

/** The core idea row: the approved entry verbatim, else the typed absence (`NOT_RECORDED`). */
export function coreIdeaText(core: AiNativeProfileCore): { v: string; absent: boolean } {
  if (core.core_idea) return { v: `${core.core_idea.text} · ${core.core_idea.entry_id}`, absent: false };
  return { v: CORE_NOT_RECORDED, absent: true };
}

/** The invariant rows: every approved invariant verbatim, else one typed absence. */
export function invariantTexts(core: AiNativeProfileCore): { v: string; absent: boolean }[] {
  if (core.invariants.length === 0) return [{ v: core.absence === "NOT_RECORDED" ? CORE_NOT_RECORDED : "none approved in this revision", absent: true }];
  return core.invariants.map((entry) => ({ v: `${entry.text} · ${entry.entry_id}`, absent: false }));
}

/** The revision line of the approved core, or the absence. */
export function coreRevisionText(core: AiNativeProfileCore, at: (ms: number) => string): string {
  if (core.core_revision === null) return `${CORE_NOT_RECORDED} · ${core.drafts.length} draft ${core.drafts.length === 1 ? "entry" : "entries"}`;
  return `${core.core_revision} · seq ${core.revision_seq ?? "not published"} · ${core.approved_by ?? "approver not published"} · ${core.approved_at_utc_ms !== null ? at(core.approved_at_utc_ms) : "time not published"}`;
}

/** Every entry an approval may name: the approved set first (kept unless unticked), then the drafts. */
export function coreCandidates(core: AiNativeProfileCore): AiNativeCoreEntry[] {
  const seen = new Set<string>();
  const out: AiNativeCoreEntry[] = [];
  for (const entry of [...(core.core_idea ? [core.core_idea] : []), ...core.invariants, ...core.drafts]) {
    if (seen.has(entry.entry_id)) continue;
    seen.add(entry.entry_id);
    out.push(entry);
  }
  return out;
}

export interface CoreSelection {
  coreIdea: string | null;
  invariants: string[];
}

/** The selection an approval starts from: the approved set as the server published it. */
export function approvedSelection(core: AiNativeProfileCore): CoreSelection {
  return { coreIdea: core.core_idea?.entry_id ?? null, invariants: core.invariants.map((entry) => entry.entry_id) };
}

/* ---------------------------------------------------------------- writes */

export interface ProfileWrites {
  accept: (record: AcceptableRecord) => Promise<AiNativeRefusal | null>;
  createCoreEntry: (entry: { kind: AiNativeCoreEntry["kind"]; text: string }) => Promise<AiNativeRefusal | null>;
  /** The refusal plus, on a CAS loss, the core revision the server now holds (`details.current_core_revision`). */
  approveCore: (expected: string | null, selection: CoreSelection) => Promise<{ refusal: AiNativeRefusal; currentRevision: string | null } | null>;
}

/**
 * The three user writes of one alpha's profile. `announce` speaks the receipt
 * in the screen's one live region; the profile is read again after each answer.
 */
export function useProfileWrites(options: {
  actor: string;
  workspaceKey: string;
  alphaId: string | null;
  sessionId: string | null;
  announce: (text: string, key: string) => void;
}): ProfileWrites {
  const { actor, workspaceKey, alphaId, sessionId, announce } = options;
  const client = useQueryClient();
  const keys = useIntentKeys();
  const profileKey = aiNativeKeys.profile(actor, workspaceKey, alphaId ?? "@none");
  const reread = useCallback(() => void client.invalidateQueries({ queryKey: profileKey }), [client, profileKey]);

  const accept = useCallback(
    async (record: AcceptableRecord) => {
      const intent = `accept:${record.record_id}`;
      try {
        const receipt = await memoryApi.acceptRecord(record.record_id, keys.keyFor(intent));
        keys.settle(intent);
        announce(`accepted · ${receipt.record_id} · ${receipt.acceptance_id} · recorded as yours`, `accept:${receipt.acceptance_id}`);
        reread();
        return null;
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        reread();
        return toAiNativeRefusal(error);
      }
    },
    [announce, keys, reread],
  );

  const createCoreEntry = useCallback(
    async (entry: { kind: AiNativeCoreEntry["kind"]; text: string }) => {
      if (alphaId === null) return null;
      const intent = `core-entry:${alphaId}:${entry.kind}:${entry.text}`;
      try {
        const written = await memoryApi.createCoreEntry(alphaId, { kind: entry.kind, text: entry.text, refs: [], session_id: sessionId, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        announce(`draft ${written.kind === "CORE_IDEA" ? "core idea" : "invariant"} saved · ${written.entry_id} · not a profile fact until approved`, `core-entry:${written.entry_id}`);
        reread();
        return null;
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        return toAiNativeRefusal(error);
      }
    },
    [alphaId, announce, keys, reread, sessionId],
  );

  const approveCore = useCallback(
    async (expected: string | null, selection: CoreSelection) => {
      if (alphaId === null) return null;
      const intent = `core-approve:${alphaId}:${expected ?? "-"}:${selection.coreIdea ?? "-"}:${selection.invariants.join(",")}`;
      try {
        const answer = await memoryApi.approveCore(alphaId, {
          expected_core_revision: expected,
          core_idea_entry_id: selection.coreIdea,
          invariant_entry_ids: selection.invariants,
          idempotency_key: keys.keyFor(intent),
        });
        keys.settle(intent);
        announce(`core approved · ${answer.core.core_revision ?? "revision not published"} · ${answer.core.invariants.length} invariants`, `core-approve:${answer.core.core_revision ?? "-"}`);
        reread();
        return null;
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        const details = memoryDetails(error) as { current_core_revision?: string | null } | null;
        reread();
        return { refusal: toAiNativeRefusal(error), currentRevision: details?.current_core_revision ?? null };
      }
    },
    [alphaId, announce, keys, reread],
  );

  return { accept, createCoreEntry, approveCore };
}
