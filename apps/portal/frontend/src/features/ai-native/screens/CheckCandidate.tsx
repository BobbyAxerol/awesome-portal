/**
 * AI Native Loop — `Check candidate` shared by 03 Refine and 06 Next
 * (S11-A1, F10-05).
 *
 * One request shape and one intent key for both focuses (`authoring.validate`
 * on the exact head bytes, `expected_source_digest` = the head digest), so a
 * Check from 06 and a Check from 03 of the same bytes replay one record. On
 * 06 the row shows the server's newest record of the head bytes (the B1
 * latest-validation read: FAIL / EXPIRED survive a reload) and offers Check
 * from the snapshot's `authoring.validate` affordance; Register then follows
 * the server's `alpha.register_draft` affordance as before.
 *
 * What this never does: mark a draft checked before the record is read,
 * re-check by itself, or register anything.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { authoringApi } from "../api/authoringClient";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { ActionAffordance, AiNativeDraft, AiNativeValidation, AiNativeValidationCreateRequest } from "../api/types";
import { AbsentAction, actionState } from "../shell/ActionButton";
import { isTransit, useIntentKeys } from "../state/drafts";
import { gateCounts, heldCopy, latestRecordOf, refineKeys, useLatestValidation, validationWord } from "../state/refine";
import { Kv } from "./StartResearch";

export const CHECK_LABEL = "Check candidate";

/** The one intent of a Check: the exact draft, revision and bytes. */
export function checkIntent(draft: Pick<AiNativeDraft, "draft_id" | "head">): string {
  return `check:${draft.draft_id}:${draft.head.revision_id}:${draft.head.source_digest}`;
}

/** The one request body of a Check (the session only when the draft is the session's). */
export function checkRequest(draft: Pick<AiNativeDraft, "draft_id" | "head">, sessionId: string | null, sessionDraft: boolean, idempotencyKey: string): AiNativeValidationCreateRequest {
  return {
    draft_id: draft.draft_id,
    revision_id: draft.head.revision_id,
    expected_source_digest: draft.head.source_digest,
    ...(sessionId && sessionDraft ? { session_id: sessionId } : {}),
    idempotency_key: idempotencyKey,
  };
}

/** S11-F2 (C-M1): the state of the latest-validation read; NOT_RUN only once it answered with no record. */
export interface LatestReadState {
  pending: boolean;
  refusal: { code: string | null; message: string } | null;
}
export const CHECK_READING = "reading the latest check…";

/** The check line of the head bytes: the record's word and gate counts, or the typed absence (loading ≠ unavailable ≠ empty). */
export function checkLine(record: AiNativeValidation | null, headDigest: string | null, read: LatestReadState = { pending: false, refusal: null }): { value: string; absent: boolean; title: string } {
  // S11-F2 (C-M1): a record written by this view wins; else the read decides between loading, refused and empty.
  if (record === null && read.refusal !== null) {
    const value = `NOT_READABLE · ${read.refusal.code ?? "no code"}`;
    return { value, absent: true, title: `${value} · ${read.refusal.message} · the latest check is not known · Check candidate still asks the server` };
  }
  if (record === null && read.pending) return { value: CHECK_READING, absent: true, title: `${CHECK_READING} · the server's newest record of the head bytes` };
  if (record === null) return { value: "NOT_RUN · no check on these bytes", absent: true, title: "NOT_RUN · no check on these bytes · the server holds no validation of the head bytes" };
  const gates = record.upstream_gates ? gateCounts(record.upstream_gates.gates) : "gates not run";
  const value = `${record.validation_id} · ${validationWord(record, headDigest)} · ${gates}`;
  return { value, absent: false, title: `${value} · ${record.statement}` };
}

/**
 * S12-P29A (F35): what a closed row says. The server closes Check on bytes it already checked (`NOT_IN_PHASE`, its
 * detail names the receipt), and with that record in hand the row can say what comes next. The server's row stays the
 * gate: an open row is never closed by a record, and without a record the generic sentence and the detail stand.
 */
export function checkClosedWords(affordance: ActionAffordance | null, record: AiNativeValidation | null, headDigest: string | null): string | null {
  if (affordance === null || affordance.enabled || affordance.reason_code !== "AI_NATIVE_REASON_NOT_IN_PHASE" || record === null) return null;
  const word = validationWord(record, headDigest);
  if (word === "PASS") return "already checked · PASS on these bytes · next: Register";
  if (word === "FAIL") return "already checked · FAIL on these bytes · next: change the draft, then check the new revision";
  return null;
}

export function CheckCandidateRow({
  actor,
  workspaceKey,
  draft,
  sessionId,
  sessionDraft,
  checkAffordance,
  onChecked,
  announce,
}: {
  actor: string;
  workspaceKey: string;
  draft: AiNativeDraft;
  sessionId: string | null;
  sessionDraft: boolean;
  checkAffordance: ActionAffordance | null;
  onChecked: (record: AiNativeValidation) => void;
  announce?: (line: string, key: string) => void;
}) {
  const client = useQueryClient();
  const keys = useIntentKeys();
  const inFlight = useRef(false);
  const [checking, setChecking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [checked, setChecked] = useState<AiNativeValidation | null>(null);
  const latestQuery = useLatestValidation(actor, workspaceKey, draft.draft_id, draft.head.revision_id, true);
  const latest = latestRecordOf(latestQuery.data?.body ?? null, draft);
  const record = checked && checked.draft_id === draft.draft_id && checked.source_digest === draft.head.source_digest ? checked : latest;
  const { refetch } = latestQuery;
  useEffect(() => {
    setChecked(null);
    setRefusal(null);
  }, [draft.head.revision_id]);

  const state = sessionDraft
    ? actionState(checkAffordance, "not offered in this session", checking ? "checking · one request per click" : null)
    : actionState(null, "this draft is not the session's · check it on 03 Refine");
  const check = async () => {
    if (inFlight.current) return;
    const intent = checkIntent(draft);
    inFlight.current = true;
    setChecking(true);
    setRefusal(null);
    try {
      const written = await authoringApi.createValidation(checkRequest(draft, sessionId, sessionDraft, keys.keyFor(intent)));
      keys.settle(intent);
      client.setQueryData(refineKeys.validation(actor, workspaceKey, written.validation_id), heldCopy(written));
      setChecked(written);
      announce?.(`${written.validation_id} · ${validationWord(written, draft.head.source_digest)} · ${written.statement}`, `check:${written.validation_id}`);
      void refetch();
      onChecked(written);
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      const answer = toAiNativeRefusal(error);
      setRefusal(`not checked · ${answer.code ? `${answer.code} · ` : ""}${answer.message} · nothing registered`);
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  };
  const latestRefusal = latestQuery.error ? toAiNativeRefusal(latestQuery.error) : null; // S11-F2 (C-M1)
  const line = checkLine(record, draft.head.source_digest, { pending: latestQuery.isPending && latestQuery.data === undefined, refusal: latestRefusal ? { code: latestRefusal.code, message: latestRefusal.message } : null });
  return (
    <div data-check-candidate>
      <Kv k="check" v={line.value} absent={line.absent} title={line.title} width={72} />
      {state.enabled ? (
        <span className="an-action" data-action-id="authoring.validate">
          <button type="button" className="an-btn quiet" aria-busy={checking || undefined} title={`authoring.validate · parse + gates on the ${draft.head.revision_id} bytes · no source write`} onClick={() => void check()} data-control="check-candidate">
            {CHECK_LABEL}
          </button>
        </span>
      ) : (
        <AbsentAction kind={state.kind ?? "NOT_ENABLED"} label={CHECK_LABEL} reason={(sessionDraft ? checkClosedWords(checkAffordance, record, draft.head.source_digest) : null) ?? state.reason ?? "not offered in this session"} does="authoring.validate · parse + gates on the exact bytes" variant="quiet" detail={state.detail} />
      )}
      {refusal ? (
        <div className="an-reason mono" role="alert" data-check-refusal>
          {refusal}
        </div>
      ) : null}
    </div>
  );
}
